import type { SizeChart, SizeSpec } from '../sizeChart';
import { fitLine, htmlText, round1, type Gender, type ImportedColor, type ImportedProduct } from './types';

export interface ShopifyProduct {
  id?: number;
  title?: string;
  handle?: string;
  description?: string;
  vendor?: string;
  type?: string;
  tags?: string[];
  price?: number;
  compare_at_price?: number | null;
  options?: ({ name?: string; values?: string[] } | string)[];
  variants?: {
    option1?: string | null;
    option2?: string | null;
    option3?: string | null;
    available?: boolean;
    price?: number;
    compare_at_price?: number | null;
    featured_image?: { src?: string } | null;
  }[];
  images?: string[];
  featured_image?: string | null;
}

export interface ShopifyStore {
  key: string;
  brand: string;
  origin: string;
  gender?: Gender;
}

function https(src: string | undefined | null): string | undefined {
  if (!src) return undefined;
  const url = src.startsWith('//') ? `https:${src}` : src;
  return /^https:\/\/[a-z0-9.-]+\//i.test(url) ? url : undefined;
}

export const slug = (text: string) =>
  text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

function optionNames(p: ShopifyProduct): string[] {
  return (p.options ?? []).map((o) => (typeof o === 'string' ? o : o?.name ?? '').toLowerCase());
}

const FLAT_CHEST_BELOW_CM = 60;

function cmOf(inches: string, cm: string | undefined): number {
  return cm !== undefined ? Number(cm) : Number(inches) * 2.54;
}

export function parseMeasurements(text: string): { garment: NonNullable<SizeSpec['garment']>; stretches: boolean } | null {
  const line = text.split('\n').find((l) => /^measurements\b/i.test(l.trim()));
  if (!line) return null;
  const garment: NonNullable<SizeSpec['garment']> = {};
  const re = /(\d+(?:\.\d+)?)\s*(?:"|”|in\b)\s*(?:\((\d+(?:\.\d+)?)\s*cm\))?\s*(length|bust|chest|waist|hips?|inseam|rise|sleeve|shoulders?)/gi;
  let chestAsWritten: number | undefined;
  for (const m of line.matchAll(re)) {
    const cm = cmOf(m[1], m[2]);
    const what = m[3].toLowerCase();
    if (what === 'bust' || what === 'chest') {
      chestAsWritten = cm;
      garment.chestCm = round1(cm < FLAT_CHEST_BELOW_CM ? cm * 2 : cm);
    } else if (what === 'waist') garment.waistCm = round1(cm < 45 ? cm * 2 : cm);
    else if (what.startsWith('hip')) garment.hipsCm = round1(cm < 45 ? cm * 2 : cm);
    else if (what === 'length') garment.lengthCm = round1(cm);
    else if (what === 'inseam') garment.inseamCm = round1(cm);
    else if (what === 'rise') garment.riseCm = round1(cm);
    else if (what === 'sleeve') garment.sleeveCm = round1(cm);
    else if (what.startsWith('shoulder')) garment.shoulderCm = round1(cm);
  }
  if (chestAsWritten !== undefined && chestAsWritten >= FLAT_CHEST_BELOW_CM && garment.lengthCm !== undefined && chestAsWritten < garment.lengthCm) {
    garment.chestCm = round1(chestAsWritten * 2);
  }
  return Object.keys(garment).length > 0 ? { garment, stretches: /stretch/i.test(line) } : null;
}

function genderOf(p: ShopifyProduct, store: ShopifyStore): Gender | null {
  if (store.gender) return store.gender;
  const text = `${p.type ?? ''} ${(p.tags ?? []).join(' ')}`.toLowerCase();
  const men = /\bmen'?s?\b/.test(text);
  const women = /\bwomen'?s?\b|\bladies\b/.test(text);
  return men && !women ? 'men' : women && !men ? 'women' : null;
}

export function parseShopifyProduct(p: ShopifyProduct, store: ShopifyStore): ImportedProduct | null {
  if (!p.title || !p.handle || !Array.isArray(p.variants) || p.variants.length === 0) return null;
  const names = optionNames(p);
  const colorAt = names.findIndex((n) => /colou?r/.test(n));
  const sizeAt = names.findIndex((n) => /size/.test(n));
  const opt = (v: NonNullable<ShopifyProduct['variants']>[number], i: number) =>
    i === 0 ? v.option1 : i === 1 ? v.option2 : i === 2 ? v.option3 : undefined;

  const colors: ImportedColor[] = [];
  const sizes: string[] = [];
  for (const v of p.variants) {
    const color = colorAt >= 0 ? opt(v, colorAt) : null;
    const size = sizeAt >= 0 ? opt(v, sizeAt) : null;
    const code = color ? slug(color) : '';
    if (color && code && !colors.some((c) => c.code === code)) {
      colors.push({ code, name: color, image: https(v.featured_image?.src) });
    }
    if (size && !sizes.includes(size)) sizes.push(size);
  }
  const fallbackImage = https(p.featured_image) ?? https(p.images?.[0]);
  if (colors.length === 0) colors.push({ code: 'default', name: 'As shown', image: fallbackImage });
  for (const c of colors) c.image ??= fallbackImage;
  if (sizes.length === 0) sizes.push('One Size');

  const text = htmlText(p.description ?? '');
  const lines = text.split('\n');
  const measured = parseMeasurements(text);
  const sizeChart: SizeChart | null =
    measured && sizes.length === 1
      ? {
          [sizes[0]]: {
            garment: measured.garment,
            lengthCm: measured.garment.lengthCm,
            inseamCm: measured.garment.inseamCm,
            ...(measured.stretches ? { stretches: true } : {}),
          },
        }
      : null;
  const fabric = lines.find((l) => /^fabrics?:/i.test(l))?.replace(/^fabrics?:\s*/i, '') ?? null;

  const price = (p.price ?? p.variants[0].price ?? 0) / 100;
  const compare = p.compare_at_price ?? p.variants[0].compare_at_price ?? null;
  const onSale = typeof compare === 'number' && compare > (p.price ?? 0);
  return {
    brand: store.brand,
    platform: 'shopify',
    id: `${store.key}:${p.handle}`,
    url: `${store.origin}/products/${p.handle}`,
    name: p.title,
    price: onSale ? compare / 100 : price,
    salePrice: onSale ? price : null,
    currency: 'USD',
    gender: genderOf(p, store),
    category: p.type ?? '',
    fitText: fitLine(lines.filter((l) => !/^(fabrics?|measurements|made in):/i.test(l))),
    fabricText: fabric,
    colors,
    sizes,
    sizeChart,
    chartBasis: sizeChart ? 'garment' : null,
    modelNote: null,
  };
}
