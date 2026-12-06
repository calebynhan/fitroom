import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCatalog, productImage } from '../catalog/types';
import { browsableStores, loadStores, storeList } from './stores';

const INDEX = {
  brands: [
    { key: 'uniqlo', brand: 'UNIQLO', file: '/catalog.json', items: 34 },
    { key: 'br', brand: 'Banana Republic', file: '/catalogs/br.json', items: 107 },
    { key: 'bad', brand: 'Elsewhere', file: 'https://example.com/x.json', items: 3 },
    { key: 'empty', brand: 'Empty', file: '/catalogs/empty.json', items: 0 },
  ],
};

describe('storeList', () => {
  it('lists the browsable stores from the index, then link-only brands', () => {
    const stores = storeList(INDEX, ['UNIQLO', 'Banana Republic', 'Gap', 'Nike']);
    expect(stores.map((s) => [s.name, s.file])).toEqual([
      ['UNIQLO', '/catalog.json'],
      ['Banana Republic', '/catalogs/br.json'],
      ['Gap', null],
      ['Nike', null],
    ]);
  });

  it('falls back to UNIQLO when there is no index', () => {
    const stores = storeList(null, ['UNIQLO', 'Gap']);
    expect(stores.map((s) => [s.key, s.file])).toEqual([
      ['uniqlo', '/catalog.json'],
      ['gap', null],
    ]);
  });

  it('treats an HTML answer (no index file, the app shell) as no index', async () => {
    const html = async () => new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } });
    const stores = await loadStores(html as unknown as typeof fetch);
    expect(stores[0]).toEqual({ key: 'uniqlo', name: 'UNIQLO', file: '/catalog.json' });
  });
});

describe('the catalogues shipped in public/catalogs', () => {
  const publicDir = new URL('../../public/', import.meta.url);
  const shipped = JSON.parse(readFileSync(new URL('catalogs/index.json', publicDir), 'utf8'));

  it('each loads as a store with pieces to add, photos and sizes', () => {
    const stores = browsableStores(shipped);
    expect(stores.length).toBeGreaterThan(1);
    for (const store of stores) {
      const items = parseCatalog(JSON.parse(readFileSync(new URL(store.file!.slice(1), publicDir), 'utf8')));
      expect(items.length, store.name).toBeGreaterThan(0);
      for (const item of items) {
        expect(item.colors.length, `${store.name} ${item.id}`).toBeGreaterThan(0);
        expect(item.sizes.length, `${store.name} ${item.id}`).toBeGreaterThan(0);
        expect(productImage(item, item.colors[0].code), `${store.name} ${item.id}`).toBeTruthy();
      }
    }
  });
});
