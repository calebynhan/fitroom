import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseBrandIndex, parseCatalog } from '../../api/_lib/fit/catalogItem.ts';
import { BRAND_PLANS, catalogPath, indexEntry, validateBrandItem } from './brands.ts';

const PUBLIC = join(__dirname, '../../web/public');
const read = (file: string) => JSON.parse(readFileSync(join(PUBLIC, file), 'utf8')) as Record<string, unknown>;
const brandFiles = readdirSync(join(PUBLIC, 'catalogs')).filter((f) => f.endsWith('.json') && f !== 'index.json');

describe('the brand catalogues in web/public/catalogs', () => {
  it('there is one per planned brand, and nothing else', () => {
    expect(brandFiles.sort()).toEqual(BRAND_PLANS.map((p) => `${p.key}.json`).sort());
  });

  for (const file of brandFiles) {
    const key = file.replace(/\.json$/, '');
    const plan = BRAND_PLANS.find((p) => p.key === key)!;

    it(`${file}: every item is a valid ${plan?.brand} catalogue item with a size chart`, () => {
      const data = read(`catalogs/${file}`);
      expect(data.key).toBe(key);
      expect(data.brand).toBe(plan.brand);
      expect(typeof data.source).toBe('string');
      const items = parseCatalog(data);
      expect(items.length).toBe((data.items as unknown[]).length);
      expect(items.length).toBeGreaterThanOrEqual(12);
      for (const item of items) expect([item.id, validateBrandItem(item, plan)]).toEqual([item.id, []]);
      expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    });

    it(`${file}: photos are links, never files in the repo`, () => {
      const text = readFileSync(join(PUBLIC, 'catalogs', file), 'utf8');
      expect(text).not.toMatch(/data:image\//);
      expect(existsSync(join(PUBLIC, 'catalogs', key))).toBe(false);
    });
  }

  it('index.json lists UNIQLO and every brand file, with counts that match the files', () => {
    const entries = parseBrandIndex(read('catalogs/index.json'));
    expect(entries.map((e) => e.key)).toEqual(['uniqlo', ...BRAND_PLANS.map((p) => p.key)]);
    expect(entries[0]).toEqual(indexEntry('uniqlo', 'UNIQLO', '/catalog.json', read('catalog.json')));
    for (const plan of BRAND_PLANS) {
      const entry = entries.find((e) => e.key === plan.key);
      expect(entry).toEqual(indexEntry(plan.key, plan.brand, catalogPath(plan.key), read(`catalogs/${plan.key}.json`)));
    }
  });

  it('parseBrandIndex keeps only entries that point at a catalogue file', () => {
    const good = { key: 'br', brand: 'Banana Republic', file: '/catalogs/br.json', items: 3, counts: {}, generatedAt: null };
    expect(parseBrandIndex({ brands: [good, { ...good, file: 'https://example.com/x.json' }, { ...good, items: 0 }, null] })).toEqual([good]);
    expect(parseBrandIndex(null)).toEqual([]);
  });
});
