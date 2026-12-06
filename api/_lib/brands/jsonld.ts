import type { BodyRanges, GarmentMeasurements, SizeChart, SizeSpec } from '../sizeChart';
import { slug } from './shopify';
import { fitLine, htmlText, IN_CM, round1, type Gender, type ImportedColor, type ImportedProduct } from './types';

export interface JsonLdStore {
  key: string;
  brand: string;
  origin: string;
  path: RegExp;
  images: string[];
  colorParam?: string;
  gender?: Gender;
}

type Node = Record<string, unknown>;

const MAX_SEGMENT = /^[A-Za-z0-9-]{1,160}$/;

export function jsonLdId(store: JsonLdStore, pathname: string): string | null {
  const path = pathname.replace(/\/+$/, '');
  if (!store.path.test(path)) return null;
  const segments = path.split('/').filter(Boolean);
  if (segments.length === 0 || !segments.every((s) => MAX_SEGMENT.test(s))) return null;
  return `${store.key}:${segments.join('_')}`;
}

export function jsonLdPath(store: JsonLdStore, rest: string): string | null {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(rest)) return null;
  const path = `/${rest.split('_').join('/')}`;
  return store.path.test(path) ? path : null;
}

export function jsonLdBlocks(html: string): unknown[] {
  const out: unknown[] = [];
  for (const m of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      out.push(JSON.parse(m[1].trim()));
    } catch {
      continue;
    }
  }
  return out;
}

function nodes(value: unknown, out: Node[] = []): Node[] {
  if (Array.isArray(value)) {
    for (const v of value) nodes(v, out);
  } else if (value && typeof value === 'object') {
    const node = value as Node;
    out.push(node);
    if (Array.isArray(node['@graph'])) nodes(node['@graph'], out);
  }
  return out;
}

function types(node: Node): string[] {
  const t = node['@type'];
  return (Array.isArray(t) ? t : [t]).filter((x): x is string => typeof x === 'string').map((x) => x.replace(/^https?:\/\/schema\.org\//, ''));
}

const isA = (node: Node, type: string) => types(node).includes(type);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? htmlText(v) : null);

function nameOf(v: unknown): string | null {
  if (typeof v === 'string') return text(v);
  if (v && typeof v === 'object') return text((v as Node).name);
  return null;
}

function genderOf(audience: unknown, crumbs: string[], store: JsonLdStore): Gender | null {
  if (store.gender) return store.gender;
  for (const a of list(audience)) {
    const g = a && typeof a === 'object' ? (a as Node).suggestedGender : null;
    const word = typeof g === 'string' ? g.replace(/^https?:\/\/schema\.org\//, '').toLowerCase() : '';
    if (/^(male|men|man)$/.test(word)) return 'men';
    if (/^(female|women|woman)$/.test(word)) return 'women';
    if (/^unisex$/.test(word)) return 'unisex';
  }
  const first = (crumbs[0] ?? '').toLowerCase();
  if (/^(men|mens|men's)$/.test(first)) return 'men';
  if (/^(women|womens|women's)$/.test(first)) return 'women';
  return null;
}

function imageOf(v: unknown, store: JsonLdStore): string | undefined {
  for (const item of list(v)) {
    const raw = typeof item === 'string' ? item : item && typeof item === 'object' ? ((item as Node).contentUrl ?? (item as Node).url) : null;
    if (typeof raw !== 'string') continue;
    try {
      const url = new URL(raw.replace(/&amp;/g, '&'));
      if (url.protocol === 'https:' && store.images.includes(url.hostname)) return url.href;
    } catch {
      continue;
    }
  }
  return undefined;
}

interface Price {
  price: number;
  list: number | null;
}

function priceOf(offers: unknown): Price | null {
  let best: Price | null = null;
  for (const o of list(offers)) {
    if (!o || typeof o !== 'object') continue;
    const offer = o as Node;
    const currency = offer.priceCurrency;
    if (typeof currency === 'string' && currency.toUpperCase() !== 'USD') continue;
    const raw = offer.price ?? offer.lowPrice;
    const price = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.replace(/[^0-9.]/g, '')) : NaN;
    if (!Number.isFinite(price) || price <= 0) continue;
    let listPrice: number | null = null;
    for (const s of list(offer.priceSpecification)) {
      const spec = s as Node;
      const kind = typeof spec?.priceType === 'string' ? spec.priceType : '';
      const value = Number(spec?.price);
      if (/StrikethroughPrice|ListPrice|SRP|MSRP/i.test(kind) && Number.isFinite(value) && value > price) listPrice = value;
    }
    if (!best || price < best.price) best = { price, list: listPrice };
  }
  return best;
}

type Girth = 'chestCm' | 'waistCm' | 'hipsCm';

function measureKind(q: Node): string {
  const parts = [q.valueReference, q.propertyID, q.name, q.measurementTypeOf]
    .flatMap((v) => list(v))
    .map((v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? String((v as Node)['@id'] ?? (v as Node).name ?? '') : ''));
  return parts.join(' ').replace(/^https?:\/\/schema\.org\//, '').toLowerCase();
}

function cmOf(q: Node, value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = String(q.unitCode ?? q.unitText ?? '').trim().toLowerCase();
  if (unit === 'cmt' || unit === 'cm' || unit === 'centimeters' || unit === 'centimetres') return n;
  if (unit === 'mmt' || unit === 'mm') return n / 10;
  if (unit === 'inh' || unit === 'in' || unit === 'inch' || unit === 'inches' || unit === '"') return n * IN_CM;
  return null;
}

function girthOf(kind: string): Girth | null {
  if (/chest|bust/.test(kind) && !/underbust/.test(kind)) return 'chestCm';
  if (/waist/.test(kind)) return 'waistCm';
  if (/hip/.test(kind)) return 'hipsCm';
  return null;
}

function bodyRanges(values: unknown): BodyRanges {
  const out: BodyRanges = {};
  for (const v of list(values)) {
    if (!v || typeof v !== 'object') continue;
    const q = v as Node;
    const key = girthOf(measureKind(q));
    if (!key) continue;
    const min = cmOf(q, q.minValue ?? q.value);
    const max = cmOf(q, q.maxValue ?? q.value);
    if (min !== null && max !== null && max >= min) out[key] = [round1(min), round1(max)];
  }
  return out;
}

const FLAT_BELOW: Record<Girth, number> = { chestCm: 60, waistCm: 45, hipsCm: 45 };

function garmentOf(values: unknown): GarmentMeasurements {
  const out: GarmentMeasurements = {};
  for (const v of list(values)) {
    if (!v || typeof v !== 'object') continue;
    const q = v as Node;
    const kind = measureKind(q);
    const cm = cmOf(q, q.value ?? q.maxValue);
    if (cm === null) continue;
    const girth = girthOf(kind);
    if (girth) out[girth] = round1(cm < FLAT_BELOW[girth] ? cm * 2 : cm);
    else if (/inseam|inside ?leg|insideleg/.test(kind)) out.inseamCm = round1(cm);
    else if (/sleeve/.test(kind)) out.sleeveCm = round1(cm);
    else if (/shoulder/.test(kind)) out.shoulderCm = round1(cm);
    else if (/\blength\b|wearablemeasurementlength/.test(kind)) out.lengthCm = round1(cm);
  }
  return out;
}

function sizeSpecOf(size: unknown): SizeSpec | null {
  if (!size || typeof size !== 'object') return null;
  const node = size as Node;
  const body = bodyRanges(node.suggestedMeasurement);
  const garment = garmentOf(node.hasMeasurement);
  const spec: SizeSpec = {};
  if (Object.keys(body).length > 0) {
    spec.body = body;
    for (const key of ['chestCm', 'waistCm', 'hipsCm'] as const) if (body[key]) spec[key] = body[key]![1];
  }
  if (Object.keys(garment).length > 0) {
    spec.garment = garment;
    if (garment.lengthCm !== undefined) spec.lengthCm = garment.lengthCm;
    if (garment.inseamCm !== undefined) spec.inseamCm = garment.inseamCm;
  }
  return spec.body || spec.garment ? spec : null;
}

function crumbsOf(all: Node[]): string[] {
  const crumbs = all.find((n) => isA(n, 'BreadcrumbList'));
  if (!crumbs) return [];
  return list(crumbs.itemListElement)
    .filter((e): e is Node => Boolean(e) && typeof e === 'object')
    .sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0))
    .map((e) => nameOf(e.name) ?? nameOf(e.item) ?? '')
    .filter(Boolean);
}

function productNodes(all: Node[]): { group: Node; variants: Node[] } | null {
  const group = all.find((n) => isA(n, 'ProductGroup'));
  if (group) {
    const variants = list(group.hasVariant).filter(
      (v): v is Node => Boolean(v) && typeof v === 'object' && ['color', 'size', 'offers'].some((k) => (v as Node)[k] !== undefined),
    );
    return { group, variants };
  }
  const product = all.find((n) => isA(n, 'Product') && !n.isVariantOf);
  return product ? { group: product, variants: [product] } : null;
}

export function parseJsonLdPage(html: string, store: JsonLdStore, id: string, url: string): ImportedProduct | null {
  const all = jsonLdBlocks(html).flatMap((b) => nodes(b));
  const found = productNodes(all);
  if (!found) return null;
  const { group, variants } = found;
  const name = text(group.name);
  if (!name) return null;

  const crumbs = crumbsOf(all);
  const category = [...(crumbs.length > 1 ? crumbs.slice(0, -1) : crumbs), text(group.category)].filter(Boolean).join(' · ');

  const colors: ImportedColor[] = [];
  const sizes: string[] = [];
  const chart: SizeChart = {};
  for (const v of variants) {
    const colorName = text(v.color);
    const code = colorName ? slug(colorName) : '';
    if (colorName && code && !colors.some((c) => c.code === code)) colors.push({ code, name: colorName, image: imageOf(v.image, store) });
    const sizeName = nameOf(v.size);
    if (sizeName && !sizes.includes(sizeName)) {
      sizes.push(sizeName);
      const spec = sizeSpecOf(v.size);
      if (spec) chart[sizeName] = spec;
    }
  }
  const groupImage = imageOf(group.image, store);
  if (colors.length === 0) colors.push({ code: 'default', name: 'As shown', image: groupImage });
  for (const c of colors) c.image ??= groupImage;
  if (sizes.length === 0) sizes.push('One Size');

  const price = priceOf(variants.flatMap((v) => list(v.offers)).concat(list(group.offers)));
  if (!price) return null;
  const description = text(group.description) ?? '';
  const sizeChart = Object.keys(chart).length > 0 ? chart : null;
  const basis = sizeChart ? (Object.values(sizeChart).some((s) => s.body) ? 'body' : 'garment') : null;
  return {
    brand: store.brand,
    platform: 'jsonld',
    id,
    url,
    name,
    price: price.list ?? price.price,
    salePrice: price.list ? price.price : null,
    currency: 'USD',
    gender: genderOf(group.audience ?? variants[0]?.audience, crumbs, store),
    category,
    fitText: fitLine(description.split(/\n|(?<=\.)\s+/)),
    fabricText: text(group.material) ?? text(variants[0]?.material),
    colors,
    sizes,
    sizeChart,
    chartBasis: basis,
    modelNote: null,
  };
}
