import type { SizeChart } from './sizeChart';

export type { SizeChart, SizeSpec } from './sizeChart';
export type Slot = 'top' | 'bottom';
export const SHAPES = ['tee', 'sweater', 'tank', 'shirt', 'dress', 'pants', 'shorts', 'skirt'] as const;
export type Shape = (typeof SHAPES)[number];
export const SHAPE_SLOT: Record<Shape, Slot> = { tee: 'top', sweater: 'top', tank: 'top', shirt: 'top', dress: 'top', pants: 'bottom', shorts: 'bottom', skirt: 'bottom' };
export const isOnePiece = (item: { shape: Shape }): boolean => item.shape === 'dress';
export type Fit = 'slim' | 'regular' | 'relaxed';

export interface CatalogColor {
  code: string;
  name: string;
  hex: string;
  swatch: string;
  image?: string;
  alts?: string[];
}

export interface CatalogItem {
  id: string;
  name: string;
  price: number;
  salePrice: number | null;
  slot: Slot;
  shape: Shape;
  fabric: string;
  fit: Fit;
  url: string;
  image?: string;
  colors: CatalogColor[];
  sizes: string[] | string;
  sizeChart: SizeChart | null;
  brand?: string;
  gender?: 'men' | 'women' | 'unisex';
}

const PRODUCT_ID_RE = /(?<!\d)E?(\d{6})-(\d{3})(?!\d)/i;

export function parseProductId(input: string): string | null {
  const text = input.trim();
  const full = text.match(PRODUCT_ID_RE);
  if (full) return `E${full[1]}-${full[2]}`;
  const bare = text.match(/^\d{6}$/);
  return bare ? `E${bare[0]}-000` : null;
}

export function productNumber(id: string): string {
  return id.replace(/^E/i, '').replace(/-\d{3}$/, '');
}

export function productPageUrl(id: string): string {
  return `https://www.uniqlo.com/us/en/products/${id}/00`;
}

export function swatchUrl(id: string, colorCode: string): string {
  const num = productNumber(id);
  return `https://image.uniqlo.com/UQ/ST3/WesternCommon/imagesgoods/${num}/chip/goods_${colorCode}_${num}_chip.jpg`;
}

export interface ShapeMapping {
  shape: Shape;
  slot: Slot;
  fabric: string;
}

const UNSUPPORTED = new RegExp(
  [
    '\\btights\\b', '\\bleggings?\\b', '\\bboxers?\\b', '\\bbriefs?\\b', '\\btrunks\\b', '\\bsocks?\\b', '\\bbras?\\b', '\\bbralettes?\\b',
    '\\bswim', '\\bbikinis?\\b',
    '\\bjackets?\\b', '\\bcoats?\\b', '\\bparkas?\\b', '\\bblazers?\\b', '\\bshackets?\\b', '\\bpuffers?\\b',
  ].join('|'),
  'i',
);
const UNSUPPORTED_NAME = /\bjumpsuits?\b|\brompers?\b|\boveralls\b|\bvests?\b|\bhood(ed|ie|ies)?\b|\bfull[- ]zip\b|\bcardigans?\b/i;
const DRESS = /\bdress(es)?\b(?! ?(pants|shirts?|trousers|shoes))|\bgowns?\b|\bsundress/i;
const SKIRT = /\bskirts?\b|\bskorts?\b/i;
const SHORTS = /\bshorts\b|(?<!\|\s*)\bshort\b(?![- ]?(sleeves?|length|rise|wrap|sets?)\b)|\bjorts\b|\bbermudas?\b/i;
const TANK = /\btanks?\b|\btank tops?\b|\bsleeveless\b|\bcamis?(soles?)?\b|\btube tops?\b|\bhalter tops?\b/i;
const SHIRT = /\bshirts?\b|\bblouses?\b|\boxfords?\b|\bbutton[- ](up|down)\b|\bflannels?\b/i;
const PANTS = /\bpants?\b|\btrousers?\b|\bchinos?\b|\bjeans?\b|\bjoggers?\b|\bsweatpants?\b|\bslacks?\b|\bbottoms?\b/i;
const TOP = /\bt-?shirts?\b|\btees?\b|\bsweaters?\b|\bknit|\bsweatshirts?\b|\bpullovers?\b|\bturtlenecks?\b|\bhenleys?\b/i;
export function unsupportedGarmentText(text: string): boolean {
  return UNSUPPORTED.test(text) || UNSUPPORTED_NAME.test(text);
}
const LONG_SLEEVE_NAME = /long[- ]sleeve/i;
const SHORT_SLEEVE_NAME = /short[- ]sleeve|half[- ]sleeve|\bt-?shirts?\b|\btees?\b/i;
const LONG_BY_DEFAULT = /\bsweaters?\b|\bknit|\bsweatshirts?\b|\bpullovers?\b|\bturtlenecks?\b/i;
const SHORT_SLEEVE_TAGS = new Set(['short', 'half', 'half-sleeve', 'french']);
const NO_SLEEVE_TAGS = new Set(['sleeveless', 'no-sleeve', 'none']);

const GENERIC_TOP = /\btops?\b(?![- ]?stitch)|\bpolos?\b|\btunics?\b/i;
const TOP_KINDS = new Set<Shape | 'top'>(['top', 'tank', 'shirt']);

function namedKind(text: string, sleeveless: boolean): Shape | 'top' | null {
  if (DRESS.test(text)) return 'dress';
  if (SKIRT.test(text)) return 'skirt';
  if (SHORTS.test(text)) return 'shorts';
  if (PANTS.test(text)) return 'pants';
  if (TANK.test(text) || (sleeveless && (TOP.test(text) || SHIRT.test(text)))) return 'tank';
  if (TOP.test(text)) return 'top';
  if (SHIRT.test(text)) return 'shirt';
  return null;
}

function kindOf(categoryText: string, name: string, sleeve?: string): Shape | 'top' | null {
  const sleeveless = !!sleeve && NO_SLEEVE_TAGS.has(sleeve);
  const named = namedKind(name, sleeveless);
  if (named) return named;
  const listed = namedKind(categoryText, sleeveless);
  if (GENERIC_TOP.test(name) && !(listed && TOP_KINDS.has(listed))) return sleeveless ? 'tank' : 'top';
  return listed;
}

function isLongSleeve(categoryText: string, name: string, sleeve?: string): boolean {
  if (sleeve === 'long') return true;
  if (sleeve && SHORT_SLEEVE_TAGS.has(sleeve)) return false;
  if (LONG_SLEEVE_NAME.test(name)) return true;
  if (SHORT_SLEEVE_NAME.test(name)) return false;
  return LONG_BY_DEFAULT.test(`${name} ${categoryText}`);
}

function fabricOf(shape: Shape, text: string): string {
  if (/corduroy/i.test(text)) return 'twill';
  if (/\bjean|denim|chambray/i.test(text)) return 'denim';
  if (shape === 'shirt') return /knit|jersey|polo/i.test(text) ? 'jersey' : 'woven';
  if (shape === 'dress' || shape === 'skirt' || shape === 'shorts') {
    if (/rib/i.test(text)) return 'rib_knit';
    if (/knit|jersey|sweat|fleece|t-?shirt|tee\b|tank|stretch cotton|modal/i.test(text)) return 'jersey';
    return /twill|chino|cargo|corduroy|khaki/i.test(text) ? 'twill' : 'woven';
  }
  if (shape === 'pants') {
    if (/corduroy/i.test(text)) return 'twill';
    if (/jean|denim/i.test(text)) return 'denim';
    return /sweat|jogger|jersey|fleece/i.test(text) ? 'jersey' : 'twill';
  }
  if (/cashmere/i.test(text)) return 'cashmere';
  return /sweater|knit|merino|milano/i.test(text) ? 'rib_knit' : 'jersey';
}

export function mapShape(categoryText: string, name = '', sleeve?: string): ShapeMapping | null {
  if (UNSUPPORTED.test(`${categoryText} ${name}`) || UNSUPPORTED_NAME.test(name)) return null;
  const kind = kindOf(categoryText, name, sleeve);
  if (!kind) return null;
  const shape: Shape = kind === 'top' ? (isLongSleeve(categoryText, name, sleeve) ? 'sweater' : 'tee') : kind;
  return { shape, slot: SHAPE_SLOT[shape], fabric: fabricOf(shape, `${name} ${categoryText}`) };
}

export interface UniqloTag {
  group?: string;
  tag?: string;
  tagName?: string;
}

const SLIM = /\b(slim|skinny|fitted|tight)\b/i;
const RELAXED = /\b(relaxed|loose|baggy|oversized|wide|boxy|barrel|balloon)\b/i;

function fitFromText(text: string): Fit | null {
  if (SLIM.test(text)) return 'slim';
  if (RELAXED.test(text)) return 'relaxed';
  return null;
}

export function mapFit(tags: UniqloTag[] | undefined, name: string): Fit {
  const fitTag = arrayOf(tags).find((t) => t?.group === 'top-fit' || t?.group === 'bottom-fit');
  const tagText = `${fitTag?.tag ?? ''} ${fitTag?.tagName ?? ''}`;
  const fromTag = fitFromText(tagText);
  if (fromTag) return fromTag;
  return fitFromText(name) ?? 'regular';
}

const FAMILY_RAMPS: Record<string, [string, string]> = {
  '0': ['#f2f2f0', '#2b2b2b'],
  '1': ['#f6c6c8', '#6e2130'],
  '2': ['#f7c08a', '#a8471c'],
  '3': ['#e9dcc4', '#4a3226'],
  '4': ['#f5e7a6', '#a3801f'],
  '5': ['#c9dcb6', '#2f3d25'],
  '6': ['#bcd3ea', '#1d2a44'],
  '7': ['#d9c9e6', '#4a2d5c'],
};

function lerpHex(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  const mixed = pa.map((v, i) => Math.round(v + (pb[i] - v) * t));
  return `#${mixed.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function fallbackHex(code: string): string {
  const digits = code.replace(/\D/g, '').padStart(2, '0').slice(-2);
  const ramp = FAMILY_RAMPS[digits[0]] ?? FAMILY_RAMPS['0'];
  return lerpHex(ramp[0], ramp[1], Number(digits[1]) / 9);
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

export interface UniqloDetails {
  productId?: string;
  name?: string;
  prices?: { base?: { value?: number } | null; promo?: { value?: number } | null };
  breadcrumbs?: Record<string, { locale?: string; name?: string } | undefined>;
  colors?: { displayCode?: string; name?: string }[];
  sizes?: { name?: string }[];
  images?: { main?: Record<string, { image?: string } | undefined> };
  representative?: { color?: { displayCode?: string } };
  tags?: UniqloTag[];
  rating?: { average?: number; count?: number };
  sizeGender?: string;
  sizeChartUrl?: string;
}

export type ToItemResult = { item: CatalogItem } | { error: string };

function categoryTextOf(raw: UniqloDetails): string {
  const crumbs = raw.breadcrumbs ?? {};
  return ['class', 'category', 'subcategory'].map((k) => `${crumbs[k]?.locale ?? ''} ${crumbs[k]?.name ?? ''}`).join(' ');
}

const IMAGE_HOST = /^https:\/\/image\.uniqlo\.com\//;
const COLOR_CODE = /^[A-Za-z0-9]{1,8}$/;

function arrayOf<T>(value: T[] | undefined | null): T[] {
  return Array.isArray(value) ? value : [];
}

function safeImage(url: unknown): string | undefined {
  return typeof url === 'string' && IMAGE_HOST.test(url) ? url : undefined;
}

export function alignSizeChart(chart: SizeChart | null, sizes: string[]): SizeChart | null {
  if (!chart) return null;
  const rows = sizes.filter((s) => chart[s]).map((s) => [s, chart[s]] as const);
  return rows.length > 0 ? Object.fromEntries(rows) : null;
}

function mainImage(raw: UniqloDetails, codes: string[]): string | undefined {
  const main = raw.images?.main ?? {};
  const preferred = [raw.representative?.color?.displayCode, ...codes].filter((c): c is string => Boolean(c));
  const hit = preferred.map((c) => safeImage(main[c]?.image)).find(Boolean);
  return hit ?? Object.values(main).map((m) => safeImage(m?.image)).find(Boolean);
}

const SHORT_SLEEVE_MAX_CM = 65;

export function sleeveFromChart(chart: SizeChart | null): 'short' | 'long' | undefined {
  const lengths = Object.values(chart ?? {})
    .map((spec) => spec.garment?.sleeveCm)
    .filter((n): n is number => typeof n === 'number')
    .sort((a, b) => a - b);
  if (lengths.length === 0) return undefined;
  return lengths[Math.floor(lengths.length / 2)] < SHORT_SLEEVE_MAX_CM ? 'short' : 'long';
}

function chartForSlot(chart: SizeChart | null, slot: Slot): SizeChart | null {
  if (!chart || slot === 'top') return chart;
  const rows = Object.entries(chart).map(([size, spec]) => {
    const { chestCm: _chest, body, ...rest } = spec;
    const { chestCm: _bodyChest, ...bodyRest } = body ?? {};
    return [size, { ...rest, ...(Object.keys(bodyRest).length > 0 && { body: bodyRest }) }] as const;
  });
  return Object.fromEntries(rows);
}

export function shapeOf(raw: UniqloDetails, chart: SizeChart | null = null): ShapeMapping | null {
  const name = raw.name?.replace(/[®™]/g, '').trim() ?? '';
  const sleeve = sleeveFromChart(chart) ?? arrayOf(raw.tags).find((t) => t?.group === 'sleeve')?.tag;
  return mapShape(categoryTextOf(raw), name, sleeve);
}

function genderOf(sizeGender: unknown): { gender?: 'men' | 'women' | 'unisex' } {
  if (typeof sizeGender !== 'string') return {};
  const g = sizeGender.trim().toLowerCase();
  return g.startsWith('women') ? { gender: 'women' } : g.startsWith('men') ? { gender: 'men' } : g === 'unisex' ? { gender: 'unisex' } : {};
}

export function toCatalogItem(
  id: string,
  raw: UniqloDetails,
  hexFor: (code: string) => string = fallbackHex,
  sizeChart: SizeChart | null = null,
): ToItemResult {
  const name = raw.name?.replace(/[®™]/g, '').trim();
  const base = raw.prices?.base?.value;
  if (!name || typeof base !== 'number') return { error: 'That product page did not include a name and price.' };

  const mapped = shapeOf(raw, sizeChart);
  if (!mapped) {
    const crumbs = raw.breadcrumbs ?? {};
    const label = crumbs.category?.locale ?? crumbs.class?.locale ?? 'this category';
    return { error: `${name} (${label}) is not supported yet. FitRoom tries on T-shirts, tanks, sweaters, shirts, dresses, pants, shorts and skirts so far.` };
  }

  const main = raw.images?.main ?? {};
  const colors = arrayOf(raw.colors)
    .filter((c): c is { displayCode: string; name?: string } => typeof c?.displayCode === 'string' && COLOR_CODE.test(c.displayCode))
    .map((c) => {
      const image = safeImage(main[c.displayCode]?.image);
      return {
        code: c.displayCode,
        name: titleCase(typeof c.name === 'string' ? c.name : c.displayCode),
        hex: hexFor(c.displayCode),
        swatch: swatchUrl(id, c.displayCode),
        ...(image && { image }),
      };
    });
  if (colors.length === 0) return { error: `${name} has no colourways listed.` };

  const promo = raw.prices?.promo?.value;
  const sizes = arrayOf(raw.sizes)
    .map((s) => (typeof s?.name === 'string' ? s.name.trim() : ''))
    .filter(Boolean);

  return {
    item: {
      id,
      name,
      price: base,
      salePrice: typeof promo === 'number' && promo < base ? promo : null,
      ...mapped,
      fit: mapFit(raw.tags, name),
      url: productPageUrl(id),
      image: mainImage(raw, colors.map((c) => c.code)),
      colors,
      sizes,
      sizeChart: chartForSlot(alignSizeChart(sizeChart, sizes), mapped.slot),
      ...genderOf(raw.sizeGender),
    },
  };
}
