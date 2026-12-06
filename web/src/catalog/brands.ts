import { sizedPhoto } from '@api/brands/hosts';
import type { SizingBody, SlotPrefs } from '../body/profile';
import { chartSizes, formatSize, sizeAdvice } from '../fit/sizing';
import { parseBrandIndex, parseCatalog, productImage, type BrandCatalogEntry, type CatalogItem, type Shape } from './types';

export type Department = 'women' | 'men';

export const INDEX_URL = '/catalogs/index.json';
export const DEPARTMENTS: Department[] = ['women', 'men'];
export const DEPARTMENT_LABEL: Record<Department, string> = { women: 'Women’s', men: 'Men’s' };
export const SHAPE_ORDER: Shape[] = ['tee', 'tank', 'sweater', 'shirt', 'dress', 'pants', 'shorts', 'skirt'];
export const SHAPE_LABEL: Record<Shape, string> = {
  tee: 'T-shirts',
  tank: 'Tanks',
  sweater: 'Sweaters & long sleeves',
  shirt: 'Shirts',
  dress: 'Dresses',
  pants: 'Pants',
  shorts: 'Shorts',
  skirt: 'Skirts',
};
export const CARD_PHOTO_PX = 480;

type Fetcher = (url: string) => Promise<Response>;

let indexRequest: Promise<BrandCatalogEntry[]> | null = null;
const fileRequests = new Map<string, Promise<CatalogItem[]>>();

async function readJson(fetcher: Fetcher, url: string): Promise<unknown> {
  const res = await fetcher(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

export function loadBrandIndex(fetcher: Fetcher = (url) => fetch(url)): Promise<BrandCatalogEntry[]> {
  indexRequest ??= readJson(fetcher, INDEX_URL)
    .then(parseBrandIndex)
    .catch((err: unknown) => {
      indexRequest = null;
      throw err;
    });
  return indexRequest;
}

export function loadBrandItems(entry: Pick<BrandCatalogEntry, 'file'>, fetcher: Fetcher = (url) => fetch(url)): Promise<CatalogItem[]> {
  let request = fileRequests.get(entry.file);
  if (!request) {
    request = readJson(fetcher, entry.file).then((data) => {
      const items = parseCatalog(data);
      if (items.length === 0) throw new Error(`${entry.file}: no items`);
      return items;
    });
    request.catch(() => fileRequests.delete(entry.file));
    fileRequests.set(entry.file, request);
  }
  return request;
}

export function resetBrandCacheForTest(): void {
  indexRequest = null;
  fileRequests.clear();
}

function inDepartment(item: CatalogItem, department: Department): boolean {
  const gender = item.gender ?? 'men';
  return gender === department || gender === 'unisex';
}

export function departmentsOf(items: CatalogItem[]): Department[] {
  return DEPARTMENTS.filter((d) => items.some((i) => inDepartment(i, d)));
}

export function shapesOf(items: CatalogItem[], department: Department): { shape: Shape; count: number }[] {
  return SHAPE_ORDER.map((shape) => ({ shape, count: items.filter((i) => i.shape === shape && inDepartment(i, department)).length })).filter((s) => s.count > 0);
}

export function piecesFor(items: CatalogItem[], department: Department, shape: Shape): CatalogItem[] {
  return items.filter((i) => i.shape === shape && inDepartment(i, department));
}

export interface Shelf {
  department: Department | null;
  departments: Department[];
  shape: Shape | null;
  shapes: { shape: Shape; count: number }[];
  pieces: CatalogItem[];
}

export function shelf(items: CatalogItem[], want: { department: Department | null; shape: Shape | null }, preferred: Department): Shelf {
  const departments = departmentsOf(items);
  const department = [want.department, preferred].find((d): d is Department => !!d && departments.includes(d)) ?? departments[0] ?? null;
  const shapes = department ? shapesOf(items, department) : [];
  const shape = shapes.find((s) => s.shape === want.shape)?.shape ?? shapes[0]?.shape ?? null;
  const pieces = department && shape ? piecesFor(items, department, shape) : [];
  return { department, departments, shape, shapes, pieces };
}

export function cardPhoto(item: CatalogItem, width = CARD_PHOTO_PX): string | undefined {
  const code = item.colors[0]?.code;
  const photo = (code ? productImage(item, code) : undefined) ?? item.image;
  return photo ? sizedPhoto(photo, width) : undefined;
}

export function colourCount(item: CatalogItem): string {
  return item.colors.length === 1 ? '1 colour' : `${item.colors.length} colours`;
}

export function asOf(iso: string | null, locale = 'en-US'): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

export interface SizeLine {
  text: string;
  tone: 'yours' | 'warn' | 'none';
}

export function sizeLine(item: CatalogItem, body: SizingBody | null, prefs?: SlotPrefs): SizeLine | null {
  const sizes = chartSizes(item);
  if (sizes.length === 0) return { text: 'No size chart', tone: 'none' };
  if (!body) return null;
  const advice = sizeAdvice(item, body, prefs);
  if (!advice) return null;
  if (!advice.fits) return { text: 'Runs small for you', tone: 'warn' };
  if (sizes.length === 1) return { text: 'One size: fits you', tone: 'yours' };
  const range = advice.borderline?.sizes ?? [];
  if (range.length > 1) return { text: `Between ${formatSize(range[0])} and ${formatSize(range[range.length - 1])}`, tone: 'yours' };
  return { text: `Your size ${formatSize(advice.size)}`, tone: 'yours' };
}
