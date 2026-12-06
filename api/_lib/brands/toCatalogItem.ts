import { mapShape, type CatalogColor, type CatalogItem, type Fit } from '../uniqlo';
import { hexFromColorName } from './colorNames';
import type { ImportedProduct } from './types';

const SHOPIFY_TYPES: [RegExp, string][] = [
  [/^long sleeves?$/i, 'long sleeve t-shirt'],
  [/^(tops?|graphics?|graphic tees?|basics?)$/i, 't-shirt'],
  [/^tanks?( tops?)?$/i, 'tank top'],
  [/^(crop tops?)$/i, 'tank top'],
  [/^halters?( tops?)?$/i, 'tank top'],
];

export function fitFromText(text: string | null, name: string): Fit {
  const t = `${text ?? ''} ${name}`.toLowerCase();
  const named = t.match(/\b(standard|classic|regular|relaxed|oversized|slim|skinny|tapered|athletic|loose|boxy) fit\b/)?.[1];
  if (named) return /standard|classic|regular/.test(named) ? 'regular' : /slim|skinny|tapered|athletic/.test(named) ? 'slim' : 'relaxed';
  if (/oversized|relaxed|loose|roomy|boxy|baggy|wide[- ]leg/.test(t)) return 'relaxed';
  if (/\bslim|skinny|fitted|tapered|athletic|muscle|close[- ]fit|body[- ]?con/.test(t)) return 'slim';
  return 'regular';
}

function sleeveOf(text: string): string | undefined {
  if (/long[- ]sleeve|\bl\/s\b/i.test(text)) return 'long';
  if (/short[- ]sleeve|\bs\/s\b/i.test(text)) return 'short';
  if (/sleeveless|\btank\b/i.test(text)) return 'sleeveless';
  return undefined;
}

export type BrandItemResult = { item: CatalogItem } | { error: string };

export function brandToCatalogItem(p: ImportedProduct, hexOf: (code: string) => string | null = () => null): BrandItemResult {
  let category = p.category;
  if (p.platform === 'shopify') {
    const hit = SHOPIFY_TYPES.find(([re]) => re.test(category.trim()));
    if (hit) category = hit[1];
  }
  const shape = mapShape(category, p.name, sleeveOf(`${category} ${p.name}`));
  if (!shape) {
    const kind = p.category.split(' · ').pop() || 'this kind of garment';
    return { error: `${p.name} (${kind}) is not supported yet. FitRoom tries on T-shirts, tanks, sweaters, shirts, dresses, pants, shorts and skirts so far.` };
  }
  if (p.colors.length === 0) return { error: `${p.name} has no colours listed.` };
  const colors: CatalogColor[] = p.colors.map((c) => ({
    code: c.code,
    name: c.name,
    hex: hexOf(c.code) ?? hexFromColorName(c.name) ?? '#8c8c8a',
    swatch: c.swatch ?? '',
    ...(c.image ? { image: c.image } : {}),
    ...(c.alts?.length ? { alts: c.alts } : {}),
  }));
  return {
    item: {
      id: p.id,
      name: p.name,
      price: p.price,
      salePrice: p.salePrice,
      slot: shape.slot,
      shape: shape.shape,
      fabric: shape.fabric,
      fit: fitFromText(p.fitText, p.name),
      url: p.url,
      image: colors[0].image,
      colors,
      sizes: p.sizes,
      sizeChart: p.sizeChart,
      brand: p.brand,
      ...(p.gender ? { gender: p.gender } : {}),
    },
  };
}
