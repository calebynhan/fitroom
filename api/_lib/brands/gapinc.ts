// Gap Inc.'s four brands (Banana Republic, Gap, Old Navy, Athleta) share one site platform and one size-chart system
// (checked on Banana Republic, 2026-12-06):
// - The product page (/browse/product.do?pid=<style or colour id>) embeds the style in its Next.js payload
//   (self.__next_f.push strings): name, merchandise hierarchy (MENS / WOMENS, class), web product type, the "Size &
//   fit" and "Fabric & care" bullets, the size chart id, and per variant (REGULAR, TALL, PETITE) the sizes and the
//   colours (customer choices) with their photos.
// - Size charts are BODY charts per category: /Asset_Archive/AllBrands/sizeChart/v3/data/<code>/us_charts.js maps a
//   chart id to a file under data/<code>/current/, whose tables (regular, petite, tall, bottoms) give per size the
//   chest or bust, waist and hip, as ranges ("38 - 40") or one value per numeric size (women's 000-20, two numeric
//   sizes per letter). The inches are the authority: the cm columns have typos ("83 ½").
import type { BodyRanges, RangeCm, SizeChart, SizeSpec } from '../sizeChart';
import { fitLine, IN_CM, parseInches, round1, type Gender, type ImportedColor, type ImportedProduct } from './types';

export interface GapBrand {
  key: string;
  brand: string;
  /** The size-chart data folder. */
  chartCode: string;
  origin: string;
}

export const GAP_BRANDS: Record<string, GapBrand> = {
  'bananarepublic.gap.com': { key: 'br', brand: 'Banana Republic', chartCode: 'br', origin: 'https://bananarepublic.gap.com' },
  'www.gap.com': { key: 'gap', brand: 'Gap', chartCode: 'gap', origin: 'https://www.gap.com' },
  'oldnavy.gap.com': { key: 'on', brand: 'Old Navy', chartCode: 'on', origin: 'https://oldnavy.gap.com' },
  'athleta.gap.com': { key: 'at', brand: 'Athleta', chartCode: 'at', origin: 'https://athleta.gap.com' },
};

/** "…/browse/product.do?pid=811426012&cid=…" -> "811426012" (a colour's id; its first 6 digits are the style). */
export function parseGapPid(url: URL): string | null {
  const pid = url.searchParams.get('pid') ?? url.pathname.match(/\/(\d{6,13})(?:\.html)?$/)?.[1] ?? null;
  return pid && /^\d{6,13}$/.test(pid) ? pid : null;
}

export const chartIndexPath = (b: GapBrand) => `/Asset_Archive/AllBrands/sizeChart/v3/data/${b.chartCode}/us_charts.js`;
export const chartFilePath = (b: GapBrand, file: string) => `/Asset_Archive/AllBrands/sizeChart/v3/data/${b.chartCode}/current/${file}`;

interface GapStyle {
  style_id?: string;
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

/**
 * Every colour's richest copy in the payload: a page can carry a colour more than once, the first copy without its
 * photos (the men's tee's variants) and a later one with them.
 */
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
      // not JSON after all: skip
    }
  }
  return out;
}

/** The object literal starting at `start` ('{'), strings and escapes respected. */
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

/** The object after `"a":{"b"` style keys, whitespace allowed between the tokens. */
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

/** The Next.js payload: every self.__next_f.push([1,"…"]) string, decoded and joined. */
function flightText(html: string): string {
  let out = '';
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) {
    try {
      out += JSON.parse(m[1]) as string;
    } catch {
      // a chunk that isn't a plain string: skip it
    }
  }
  return out;
}

export interface GapPage {
  product: ImportedProduct;
  chartId: string | null;
  /** Garment numbers the page gives for one size ("Measurements (from size S): Regular body length: 53\""). */
  measuredSize: { size: string; lengthCm?: number } | null;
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
  const length = bullets.map((b) => b.match(/^(?:regular )?body length:\s*([\d.¼½¾ ]+)"/i)?.[1]).find(Boolean);
  const inches = length ? parseInches(length)[0] : undefined;
  return { size: from.trim(), lengthCm: inches ? round1(inches * IN_CM) : undefined };
}

export function parseGapPage(html: string, brand: GapBrand, pid: string): GapPage | null {
  const flight = flightText(html);
  const styleId = pid.slice(0, 6);
  const styles = jsonAfter(flight, `"styles":{"${styleId}"`) as Record<string, GapStyle> | null;
  const style = styles?.[styleId];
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
    return {
      code: id,
      name: (c.description ?? first.description)?.trim() || 'As shown',
      image: at(path),
      swatch: at(c.swatchImage ?? first.swatchImage),
    };
  });
  // the colour the link names first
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

/** The chart file for a chart id, from us_charts.js ({ "35401": ["menShirts.js", 0], … }). */
export function chartFileFor(index: unknown, chartId: string): string | null {
  const entry = (index as Record<string, unknown> | null)?.[chartId];
  const file = Array.isArray(entry) ? entry[0] : null;
  return typeof file === 'string' && /^[\w.-]+\.js$/.test(file) ? file : null;
}

interface ChartCell {
  /** A size name, or (measurement columns) { inches, cm }. */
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

/** The size names as a product lists them vs a chart's ("M Tall", "S P", "32W"): one comparable form. */
const sizeKey = (s: string) => s.trim().toUpperCase().replace(/\s+/g, ' ').replace(/^(\d+)W$/, '$1');

/**
 * Body ranges per product size from a Gap Inc. chart. A product size matches a table's letter sizes ("sizes") or its
 * numeric sizes ("size"); several numeric columns for one letter (women's XS = 0 and 2) make one range from the
 * smallest to the largest. Waist sizes ("32W") that no table lists get the waist the name says (31.5-32.5").
 * Tables named regular (then bottoms, then any) are searched first; petite and tall ones only for their own sizes.
 */
export function parseGapChart(chart: unknown, sizes: string[]): SizeChart | null {
  const tables = (chart as { size_chart_section?: { tables?: ChartTable[] } } | null)?.size_chart_section?.tables;
  if (!Array.isArray(tables)) return null;
  const order = [...tables].sort((a, b) => rank(a.table_name) - rank(b.table_name));
  const out: SizeChart = {};
  for (const size of sizes) {
    const key = sizeKey(size);
    let spec: SizeSpec | null = null;
    for (const table of order) {
      const content = table.content ?? {};
      for (const labelKey of ['sizes', 'size']) {
        const labels = cellsOf(content[labelKey]);
        if (!labels) continue;
        const cols = labels.map((c, i) => [i, labelOf(c)] as const).filter(([, l]) => sizeKey(l) === key).map(([i]) => i);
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
    if (!spec && /^\d{2}$/.test(key) && waist >= 24 && waist <= 50) {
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
