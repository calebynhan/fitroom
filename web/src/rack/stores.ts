import { BRAND_NAMES } from '@api/brands/hosts';

export interface Store {
  key: string;
  name: string;
  file: string | null;
}

export const STORE_INDEX_URL = '/catalogs/index.json';
const UNIQLO: Store = { key: 'uniqlo', name: 'UNIQLO', file: '/catalog.json' };
const CATALOG_FILE = /^\/(catalog|catalogs\/[a-z]{2,8})\.json$/;

const slug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function browsableStores(index: unknown): Store[] {
  const list = (index as { brands?: unknown } | null)?.brands;
  if (!Array.isArray(list)) return [];
  return list.flatMap((b: unknown) => {
    const e = b as { key?: unknown; brand?: unknown; file?: unknown; items?: unknown } | null;
    const ok = e && typeof e.key === 'string' && typeof e.brand === 'string' && typeof e.file === 'string' && CATALOG_FILE.test(e.file) && typeof e.items === 'number' && e.items > 0;
    return ok ? [{ key: e.key as string, name: e.brand as string, file: e.file as string }] : [];
  });
}

export function storeList(index: unknown, linkBrands: readonly string[] = BRAND_NAMES): Store[] {
  const browsable = browsableStores(index);
  const stores = browsable.length ? browsable : [UNIQLO];
  const named = new Set(stores.map((s) => s.name.toLowerCase()));
  const links = linkBrands.filter((n) => !named.has(n.toLowerCase())).map((name) => ({ key: slug(name), name, file: null }));
  return [...stores, ...links];
}

export async function loadStores(fetcher: typeof fetch = fetch): Promise<Store[]> {
  try {
    const res = await fetcher(STORE_INDEX_URL);
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !type.includes('json')) return storeList(null);
    return storeList(await res.json());
  } catch {
    return storeList(null);
  }
}
