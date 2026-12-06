import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { fetchUniqlo } from '../api/_lib/uniqloClient.ts';

const API_BASE = 'https://www.uniqlo.com/us/api/commerce/v5/en';
const DEFAULT_OUT = 'research/accuracy/data/model-sizes.json';
const NET = { timeoutMs: 12_000, retries: 2, retryDelayMs: 800 };

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export function modelFields(node: Json, path = ''): { path: string; value: Json }[] {
  if (node === null || typeof node !== 'object') return [];
  const out: { path: string; value: Json }[] = [];
  const entries: [string, Json][] = Array.isArray(node) ? node.map((v, i) => [`[${i}]`, v]) : Object.entries(node);
  for (const [key, value] of entries) {
    const here = Array.isArray(node) ? `${path}${key}` : path ? `${path}.${key}` : key;
    if (!Array.isArray(node) && /model/i.test(key)) out.push({ path: here, value });
    else out.push(...modelFields(value, here));
  }
  return out;
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { out: { type: 'string', default: DEFAULT_OUT } } });
  const catalog = JSON.parse(readFileSync(resolve('web/public/catalog.json'), 'utf8')) as { items: { id: string; name: string }[] };
  const rows: { id: string; name: string; fields: { path: string; value: Json }[]; images?: Json; error?: string }[] = [];
  for (const item of catalog.items) {
    const url = `${API_BASE}/products/${item.id}/price-groups/00/details?includeModelSize=true&httpFailure=true`;
    const res = await fetchUniqlo<{ [key: string]: Json }>(url, NET);
    if (!res.ok) {
      rows.push({ id: item.id, name: item.name, fields: [], error: res.reason });
      console.log(`${item.id} ${item.name}: ${res.reason}`);
      continue;
    }
    const fields = modelFields(res.data);
    rows.push({ id: item.id, name: item.name, fields, images: res.data.images ?? null });
    console.log(`${item.id} ${item.name}: ${fields.length} model field(s)`);
  }
  const out = resolve(values.out!);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify({ source: API_BASE, generatedAt: new Date().toISOString(), items: rows }, null, 1)}\n`);
  const withModel = rows.filter((r) => r.fields.length > 0).length;
  console.log(`\n${withModel}/${rows.length} items carry model fields -> ${out}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
