// A product from any brand, as an adapter reads it off the brand's own site, before FitRoom decides whether it can
// size and try it on (brands/toCatalogItem.ts). Adapters parse; they never fetch (brands/fetch.ts does, from
// allowlisted hosts only). docs/any-brand-roadmap.md, M1.
import type { SizeChart } from '../sizeChart';

export type Gender = 'men' | 'women' | 'unisex';

export interface ImportedColor {
  /** The brand's own colour id (a Shopify option value, a Gap customer-choice id). */
  code: string;
  name: string;
  /** A product photo in this colour (absolute https URL). */
  image?: string;
  swatch?: string;
}

/**
 * What a size chart describes. `body`: the body each size is made for (most brands). `garment`: the garment itself
 * (UNIQLO's finished sizes; one-size fast fashion with measurements in the description).
 */
export type ChartBasis = 'body' | 'garment';

export interface ImportedProduct {
  /** The brand as shoppers know it: "Banana Republic", "Brandy Melville". */
  brand: string;
  /** Which adapter read it. */
  platform: 'uniqlo' | 'gapinc' | 'shopify';
  /** Unique across brands: "<brand key>:<the brand's id>", e.g. "br:811426012". */
  id: string;
  /** The product page (https). */
  url: string;
  name: string;
  price: number;
  salePrice: number | null;
  currency: string;
  gender: Gender | null;
  /** Category words for the shape mapping ("mens tees", "Long Sleeve"). */
  category: string;
  /** The brand's fit words ("Relaxed Fit: A straight & roomy fit."), or null. */
  fitText: string | null;
  /** Fabric content ("98% cotton, 2% elastane spandex."), or null. */
  fabricText: string | null;
  colors: ImportedColor[];
  /** In the brand's order; for two-dimension sizes (waist x length) the first dimension only. */
  sizes: string[];
  sizeChart: SizeChart | null;
  chartBasis: ChartBasis | null;
  /** What the brand says about its model ("Model: Size M, 6'2\""), or null. */
  modelNote: string | null;
}

/** Inches as the brands write them ("30 ¼", "35 ½ ", "13 - 13 ½", "31.5") -> numbers (a range gives both ends). */
export function parseInches(text: string): number[] {
  const out: number[] = [];
  for (const part of text.split(/\s*[-–]\s*/)) {
    const m = part.trim().match(/^(\d+(?:\.\d+)?)?\s*(¼|½|¾|1\/4|1\/2|3\/4)?$/);
    if (!m || (!m[1] && !m[2])) continue;
    const frac = { '¼': 0.25, '1/4': 0.25, '½': 0.5, '1/2': 0.5, '¾': 0.75, '3/4': 0.75 }[m[2] ?? ''] ?? 0;
    out.push(Number(m[1] ?? 0) + frac);
  }
  return out;
}

export const IN_CM = 2.54;

export const round1 = (cm: number) => Math.round(cm * 10) / 10;

/** Plain text of a bit of HTML (descriptions). */
export function htmlText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|div)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*/g, '\n')
    .trim();
}

/** The first line naming a cut ("... fit", "fitted", "oversized"), the brand's own words. */
export function fitLine(lines: string[]): string | null {
  return lines.find((l) => /\bfit\b|\bfitted\b|oversized|relaxed|\bslim\b|tapered/i.test(l) && !/^model/i.test(l)) ?? null;
}
