import { isOnePiece, SHAPE_SLOT, SHAPES, type CatalogColor, type CatalogItem, type Shape, type SizeSpec, type Slot } from '../uniqlo';

export type { CatalogColor, CatalogItem, Shape, SizeSpec, Slot };
export { isOnePiece, SHAPE_SLOT, SHAPES };

export interface CatalogFile {
  source?: string;
  items: CatalogItem[];
}

export interface BrandCatalogEntry {
  key: string;
  brand: string;
  file: string;
  items: number;
  counts: Partial<Record<'men' | 'women' | 'unisex', Partial<Record<Shape, number>>>>;
  generatedAt: string | null;
}

export interface BrandCatalogIndex {
  generatedAt: string;
  brands: BrandCatalogEntry[];
}

const CATALOG_FILE = /^\/(catalog|catalogs\/[a-z]{2,8})\.json$/;

export function parseBrandIndex(data: unknown): BrandCatalogEntry[] {
  const list = (data as Partial<BrandCatalogIndex> | null)?.brands;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (b): b is BrandCatalogEntry =>
      !!b &&
      typeof b === 'object' &&
      typeof b.key === 'string' &&
      typeof b.brand === 'string' &&
      typeof b.file === 'string' &&
      CATALOG_FILE.test(b.file) &&
      typeof b.items === 'number' &&
      b.items > 0,
  );
}

export interface Selection {
  itemId: string;
  colorCode: string;
  size?: string;
}

export function brandName(item: Pick<CatalogItem, 'brand'>): string {
  return item.brand ?? 'UNIQLO';
}

export function noChartText(item: Pick<CatalogItem, 'brand'>): string {
  return `FitRoom can't recommend a size: ${brandName(item)}'s page gives no size chart it can read. Check the size guide on the product page.`;
}

export function productImage(item: CatalogItem, code: string): string | undefined {
  return findColor(item, code).image ?? colorImage(item.image, code);
}

export function colorImage(image: string | undefined, code: string): string | undefined {
  return image?.replace(/usgoods_\d{2}_/, `usgoods_${code}_`);
}

export function formatSizes(sizes: CatalogItem['sizes']): string {
  if (typeof sizes === 'string') return sizes;
  if (sizes.length === 0) return '';
  return sizes.length > 2 ? `${sizes[0]}-${sizes[sizes.length - 1]}` : sizes.join(', ');
}

const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function formatMoney(amount: number): string {
  return USD.format(amount);
}

export function formatPrice(item: CatalogItem): string {
  return formatMoney(item.salePrice ?? item.price);
}

export function colorLabel(item: CatalogItem, code: string): string {
  const color = findColor(item, code);
  const twins = item.colors.filter((c) => c.name === color.name).length;
  return twins > 1 ? `${color.name} (${color.code})` : color.name;
}

export function findColor(item: CatalogItem, code: string): CatalogColor {
  return item.colors.find((c) => c.code === code) ?? item.colors[0];
}

function isItem(value: unknown): value is CatalogItem {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<CatalogItem>;
  return (
    typeof v.id === 'string' &&
    typeof v.name === 'string' &&
    (v.slot === 'top' || v.slot === 'bottom') &&
    SHAPES.includes(v.shape as Shape) && SHAPE_SLOT[v.shape as Shape] === v.slot &&
    Array.isArray(v.colors) &&
    v.colors.length > 0
  );
}

export function parseCatalog(data: unknown): CatalogItem[] {
  const list = Array.isArray(data) ? data : (data as Partial<CatalogFile> | null)?.items;
  return Array.isArray(list) ? list.filter(isItem) : [];
}
