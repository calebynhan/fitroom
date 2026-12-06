import type { BodyRanges, RangeCm, SizeChart, SizeSpec } from '../sizeChart';
import { fitLine, IN_CM, parseInches, round1, type Gender, type ImportedColor, type ImportedProduct } from './types';

export interface GapBrand {
  key: string;
  brand: string;
  chartCode: string;
  origin: string;
}

export const GAP_BRANDS: Record<string, GapBrand> = {
  'bananarepublic.gap.com': { key: 'br', brand: 'Banana Republic', chartCode: 'br', origin: 'https://bananarepublic.gap.com' },
  'www.gap.com': { key: 'gap', brand: 'Gap', chartCode: 'gap', origin: 'https://www.gap.com' },
  'oldnavy.gap.com': { key: 'on', brand: 'Old Navy', chartCode: 'on', origin: 'https://oldnavy.gap.com' },
  'athleta.gap.com': { key: 'at', brand: 'Athleta', chartCode: 'at', origin: 'https://athleta.gap.com' },
};

export function parseGapPid(url: URL): string | null {
  const pid = url.searchParams.get('pid') ?? url.pathname.match(/\/(\d{6,13})(?:\.html)?$/)?.[1] ?? null;
  return pid && /^\d{6,13}$/.test(pid) ? pid : null;
}

const MAX_ALTS = 6;
export const chartIndexPath = (b: GapBrand) => `/Asset_Archive/AllBrands/sizeChart/v3/data/${b.chartCode}/us_charts.js`;
export const chartFilePath = (b: GapBrand, file: string) => `/Asset_Archive/AllBrands/sizeChart/v3/data/${b.chartCode}/current/${file}`;

interface GapStyle {
  style_id?: string;
  primary_style_id?: string;
  description?: string;
  copy_headers?: { id?: string; bullets?: string[] }[];
  size_chart_id?: string;
  merchandise_hierarchy?: { division_description?: string; class_description?: string };
  web_product_type?: string;
  primary_category_name?: string;
}

interface GapVariant {
  price?: { min_effective_price?: number; min_regular_price?: number; currency?: string };
  dimensions?: { dimensionGroupId?: string; dimensions?: { dimension?: string }[] }[];
  customer_choices?: Record<string, GapChoice>;
}

interface GapChoice {
  customer_choice_id?: string;
  description?: string;
  images?: { legacy_placement?: string; pristine_url?: string }[];
  largeImagePath?: string;
  swatchImage?: string;
}

function choicesIn(flight: string): Map<string, GapChoice> {
  const out = new Map<string, GapChoice>();
  for (const m of flight.matchAll(/"(\d{7,13})"\s*:\s*\{\s*"customer_choice_id"/g)) {
    const body = objectAt(flight, flight.indexOf('{', m.index! + m[1].length + 2));
    if (!body) continue;
    try {
      const c = JSON.parse(body) as GapChoice;
      const known = out.get(m[1]);
      if (!known || (!(known.images?.length || known.largeImagePath) && (c.images?.length || c.largeImagePath))) out.set(m[1], c);
    } catch {
    }
  }
  return out;
}

function objectAt(text: string, start: number): string | null {
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function jsonAfter(text: string, key: string): unknown {
  const pattern = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:/g, '\\s*:\\s*').replace(/\\\{/g, '\\{\\s*');
  const at = text.search(new RegExp(pattern));
  if (at < 0) return null;
  const open = text.indexOf('{', at);
  const body = open >= 0 ? objectAt(text, open) : null;
  try {
    return body ? JSON.parse(body) : null;
  } catch {
    return null;
  }
}

function flightText(html: string): string {
  let out = '';
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) {
    try {
      out += JSON.parse(m[1]) as string;
    } catch {
    }
  }
  return out;
}

export interface GapPage {
  product: ImportedProduct;
  chartId: string | null;
  measuredSize: { size: string; lengthCm?: number; inseamCm?: number } | null;
}

function genderOf(style: GapStyle): Gender | null {
  const d = `${style.merchandise_hierarchy?.division_description ?? ''} ${style.web_product_type ?? ''}`.toUpperCase();
  if (/\bWOMEN/.test(d)) return 'women';
  if (/\bMEN/.test(d)) return 'men';
  return null;
}

function measuredOf(bullets: string[]): GapPage['measuredSize'] {
  const from = bullets.map((b) => b.match(/measurements \((?:taken )?from size ([^)]+)\)/i)?.[1]).find(Boolean);
  if (!from) return null;
  const read = (pattern: RegExp) => {
    const text = bullets.map((b) => b.match(pattern)?.[1]).find(Boolean);
    const inches = text ? parseInches(text)[0] : undefined;
    return inches ? round1(inches * IN_CM) : undefined;
  };
  const lengthCm = read(/^(?:regular )?(?:body )?length:\s*([\d.¼½¾ ]+)"/i);
  const inseamCm = read(/^(?:regular )?inseam:\s*([\d.¼½¾ ]+)"/i);
  return { size: from.trim(), ...(lengthCm ? { lengthCm } : {}), ...(inseamCm ? { inseamCm } : {}) };
}

export function gapStyleId(pid: string): string {
  return pid.length >= 9 ? pid.slice(0, -3) : pid;
}

const MAX_STYLE_MAPS = 6;

function styleMapFor(flight: string, asked: string): Record<string, GapStyle> | null {
  let first: Record<string, GapStyle> | null = null;
  let seen = 0;
  for (const m of flight.matchAll(/"styles":\{"\d+":\{/g)) {
    if (seen++ >= MAX_STYLE_MAPS) break;
    const body = objectAt(flight, m.index! + '"styles":'.length);
    let map: Record<string, GapStyle> | null = null;
    try {
      map = body ? (JSON.parse(body) as Record<string, GapStyle>) : null;
    } catch {
      map = null;
    }
    if (!map) continue;
    if (map[asked] || Object.values(map).some((s) => s?.primary_style_id === asked)) return map;
    first ??= map;
  }
  return first;
}

function styleIn(styles: Record<string, GapStyle>, asked: string): string {
  if (styles[asked]) return asked;
  const ids = Object.keys(styles);
  return (
    ids.find((id) => styles[id]?.primary_style_id === asked) ??
    ids.find((id) => styles[id]?.primary_style_id === id) ??
    ids[0] ??
    asked
  );
}

export function parseGapPage(html: string, brand: GapBrand, pid: string): GapPage | null {
  const flight = flightText(html);
  const asked = gapStyleId(pid);
  const found = styleMapFor(flight, asked);
  const styleId = found ? styleIn(found, asked) : asked;
  const style = found?.[styleId];
  const variants = jsonAfter(flight, '"variants":{') as Record<string, GapVariant> | null;
  if (!style?.description || !variants) return null;
  const variant = variants.REGULAR ?? Object.values(variants)[0];
  if (!variant) return null;

  const sizeGroup = variant.dimensions?.find((g) => g.dimensionGroupId === 'sizeDimension1') ?? variant.dimensions?.[0];
  const sizes = (sizeGroup?.dimensions ?? []).map((d) => d.dimension?.trim()).filter((s): s is string => !!s);

  const rich = choicesIn(flight);
  const colors: ImportedColor[] = Object.entries(variant.customer_choices ?? {}).map(([id, first]) => {
    const c = rich.get(id) ?? first;
    const photo = c.images?.find((im) => im.legacy_placement === 'P01') ?? c.images?.[0];
    const path = photo?.pristine_url ?? c.largeImagePath;
    const at = (p: string | undefined) => (p ? `${brand.origin}/${p.replace(/^\//, '')}` : undefined);
    const alts = (c.images ?? [])
      .filter((im) => im !== photo && im.pristine_url)
      .slice(0, MAX_ALTS)
      .map((im) => at(im.pristine_url))
      .filter((u): u is string => !!u);
    return {
      code: id,
      name: (c.description ?? first.description)?.trim() || 'As shown',
      image: at(path),
      swatch: at(c.swatchImage ?? first.swatchImage),
      ...(alts.length ? { alts } : {}),
    };
  });
  colors.sort((a, b) => Number(b.code === pid) - Number(a.code === pid));
  if (colors.length === 0) return null;

  const header = (id: string) => style.copy_headers?.find((h) => h.id === id)?.bullets ?? [];
  const fitBullets = header('fitAndSizing');
  const overview = header('overview');
  const regular = variant.price?.min_regular_price;
  const effective = variant.price?.min_effective_price;
  const price = regular ?? effective ?? 0;
  const salePrice = typeof effective === 'number' && typeof regular === 'number' && effective < regular ? effective : null;

  return {
    product: {
      brand: brand.brand,
      platform: 'gapinc',
      id: `${brand.key}:${styleId}`,
      url: `${brand.origin}/browse/product.do?pid=${pid}`,
      name: style.description.trim(),
      price,
      salePrice,
      currency: variant.price?.currency ?? 'USD',
      gender: genderOf(style),
      category: [style.web_product_type, style.merchandise_hierarchy?.class_description, style.primary_category_name].filter(Boolean).join(' · '),
      fitText: fitLine(fitBullets) ?? fitLine(overview),
      fabricText: header('fabric')[0] ?? null,
      colors,
      sizes,
      sizeChart: null,
      chartBasis: null,
      modelNote: fitBullets.find((b) => /^model\b/i.test(b)) ?? null,
    },
    chartId: style.size_chart_id ?? null,
    measuredSize: measuredOf(fitBullets),
  };
}

export function withGapChart(page: GapPage, parsed: SizeChart | null): ImportedProduct {
  const chart = parsed ? { ...parsed } : null;
  const measured = page.measuredSize;
  if (chart && measured && chart[measured.size] && (measured.lengthCm || measured.inseamCm)) {
    const spec = chart[measured.size];
    const length = measured.lengthCm ? { lengthCm: measured.lengthCm } : {};
    const inseam = measured.inseamCm ? { inseamCm: measured.inseamCm } : {};
    chart[measured.size] = { ...spec, ...length, ...inseam, garment: { ...spec.garment, ...length, ...inseam } };
  }
  return { ...page.product, sizeChart: chart, chartBasis: chart ? 'body' : null };
}

export function chartFileFor(index: unknown, chartId: string): string | null {
  const entry = (index as Record<string, unknown> | null)?.[chartId];
  const file = Array.isArray(entry) ? entry[0] : null;
  return typeof file === 'string' && /^[\w.-]+\.js$/.test(file) ? file : null;
}

interface ChartCell {
  data?: string | { inches?: string; cm?: string };
  inches?: string;
  cm?: string;
}

const labelOf = (c: ChartCell | string) => (typeof c === 'string' ? c : typeof c.data === 'string' ? c.data : '');
const inchesOf = (c: ChartCell | string | undefined) =>
  !c || typeof c === 'string' ? undefined : typeof c.data === 'object' ? c.data?.inches : c.inches;

interface ChartTable {
  table_name?: string;
  content?: Record<string, { cells?: (ChartCell | string)[] } | unknown>;
}

const COLUMN: Record<string, keyof BodyRanges> = {
  CHEST: 'chestCm',
  BUST: 'chestCm',
  WAIST: 'waistCm',
  'NATURAL WAIST': 'waistCm',
  HIP: 'hipsCm',
  HIPS: 'hipsCm',
};

const cellsOf = (v: unknown): (ChartCell | string)[] | null => {
  const cells = (v as { cells?: unknown } | null)?.cells;
  return Array.isArray(cells) ? (cells as (ChartCell | string)[]) : null;
};

const sizeKey = (s: string) => s.trim().toUpperCase().replace(/\s+/g, ' ').replace(/^(\d+)W$/, '$1');

function labelKeys(label: string): string[] {
  const key = sizeKey(label);
  const pair = key.match(/^(\d+)W?\s*-\s*(\d+)W?$/) ?? key.match(/^(\d+)\s*\/\s*(\d+)$/);
  return pair ? [pair[1], pair[2]] : [key];
}

const soldByWaist = (sizes: string[]) =>
  sizes.every((s) => {
    const key = sizeKey(s);
    return !/^\d+$/.test(key) || Number(key) >= 24;
  });

export function parseGapChart(chart: unknown, sizes: string[]): SizeChart | null {
  const tables = (chart as { size_chart_section?: { tables?: ChartTable[] } } | null)?.size_chart_section?.tables;
  if (!Array.isArray(tables)) return null;
  const order = [...tables].sort((a, b) => rank(a.table_name) - rank(b.table_name));
  const byWaist = soldByWaist(sizes);
  const out: SizeChart = {};
  for (const size of sizes) {
    const key = sizeKey(size);
    let spec: SizeSpec | null = null;
    for (const table of order) {
      const content = table.content ?? {};
      for (const labelKey of ['sizes', 'size']) {
        const labels = cellsOf(content[labelKey]);
        if (!labels) continue;
        const cols = labels.map((c, i) => [i, labelOf(c)] as const).filter(([, l]) => labelKeys(l).includes(key)).map(([i]) => i);
        if (cols.length === 0) continue;
        const body: BodyRanges = {};
        for (const [name, values] of Object.entries(content)) {
          const field = COLUMN[name.trim().toUpperCase()];
          const cells = Array.isArray(values) ? (values as (ChartCell | string)[]) : cellsOf(values);
          if (!field || !cells) continue;
          const nums = cols.flatMap((i) => {
            const inches = inchesOf(cells[i]);
            return inches ? parseInches(inches) : [];
          });
          if (nums.length > 0) body[field] = [round1(Math.min(...nums) * IN_CM), round1(Math.max(...nums) * IN_CM)] as RangeCm;
        }
        if (Object.keys(body).length > 0) spec = { body, chestCm: body.chestCm?.[1], waistCm: body.waistCm?.[1], hipsCm: body.hipsCm?.[1] };
        break;
      }
      if (spec) break;
    }
    const waist = Number(key);
    if (!spec && byWaist && /^\d{2}$/.test(key) && waist >= 24 && waist <= 50) {
      const range: RangeCm = [round1((waist - 0.5) * IN_CM), round1((waist + 0.5) * IN_CM)];
      spec = { body: { waistCm: range }, waistCm: range[1] };
    }
    if (spec) out[size] = spec;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function rank(name: string | undefined): number {
  const n = (name ?? '').toLowerCase();
  return n === 'regular' ? 0 : n === 'bottoms' ? 1 : /petite|tall/.test(n) ? 3 : 2;
}
