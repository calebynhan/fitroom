import type { SizeChart } from '../sizeChart';

export type Gender = 'men' | 'women' | 'unisex';

export interface ImportedColor {
  code: string;
  name: string;
  image?: string;
  swatch?: string;
  alts?: string[];
}

export type ChartBasis = 'body' | 'garment';

export interface ImportedProduct {
  brand: string;
  platform: 'uniqlo' | 'gapinc' | 'shopify' | 'jsonld';
  id: string;
  url: string;
  name: string;
  price: number;
  salePrice: number | null;
  currency: string;
  gender: Gender | null;
  category: string;
  fitText: string | null;
  fabricText: string | null;
  colors: ImportedColor[];
  sizes: string[];
  sizeChart: SizeChart | null;
  chartBasis: ChartBasis | null;
  modelNote: string | null;
}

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

export function fitLine(lines: string[]): string | null {
  return lines.find((l) => /\bfit\b|\bfitted\b|oversized|relaxed|\bslim\b|tapered/i.test(l) && !/^model/i.test(l)) ?? null;
}
