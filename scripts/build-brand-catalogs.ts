import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { importProduct } from '../api/_lib/brands/importProduct.ts';
import type { BrandCatalogEntry, BrandCatalogIndex } from '../api/_lib/fit/catalogItem.ts';
import { ingestBrand, shortfalls, type BrandRun, type IngestOptions, type JsonResult } from './catalog/brandIngest.ts';
import { BRAND_PLANS, brandCatalogFile, catalogPath, indexEntry, type BrandPlan } from './catalog/brands.ts';

const DEFAULT_OUT_DIR = 'web/public/catalogs';
const UNIQLO_CATALOG = 'web/public/catalog.json';
const DEFAULT_PER_SHAPE = 8;
const MIN_ITEMS = 12;
const NET = { timeoutMs: 20_000, retries: 2, retryDelayMs: 1500 };
const MAX_LISTED_PROBLEMS = 12;

const log = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

function parseCli() {
  const { values } = parseArgs({
    allowPositionals: true,
    options: {
      brand: { type: 'string' },
      'per-shape': { type: 'string', default: String(DEFAULT_PER_SHAPE) },
      'out-dir': { type: 'string', default: DEFAULT_OUT_DIR },
      concurrency: { type: 'string', default: '2' },
      'dry-run': { type: 'boolean', default: false },
      'index-only': { type: 'boolean', default: false },
    },
  });
  const perShape = Number(values['per-shape']);
  if (!Number.isInteger(perShape) || perShape < 1 || perShape > 30) throw new Error('--per-shape must be 1-30');
  const concurrency = Number(values.concurrency);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 6) throw new Error('--concurrency must be 1-6');
  const keys = values.brand ? values.brand.split(',').map((k) => k.trim()).filter(Boolean) : BRAND_PLANS.map((p) => p.key);
  const unknown = keys.filter((k) => !BRAND_PLANS.some((p) => p.key === k));
  if (unknown.length > 0) throw new Error(`unknown brand ${unknown.join(', ')} (known: ${BRAND_PLANS.map((p) => p.key).join(', ')})`);
  return {
    plans: BRAND_PLANS.filter((p) => keys.includes(p.key)),
    perShape,
    concurrency,
    outDir: resolve(values['out-dir'] ?? DEFAULT_OUT_DIR),
    dryRun: values['dry-run'] ?? false,
    indexOnly: values['index-only'] ?? false,
  };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson(url: string): Promise<JsonResult> {
  let last: JsonResult = { ok: false, status: 0, reason: 'not tried' };
  for (let attempt = 0; attempt <= NET.retries; attempt += 1) {
    if (attempt > 0) await wait(NET.retryDelayMs * attempt * (last.ok === false && last.status === 429 ? 4 : 1));
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(NET.timeoutMs) });
      if (!res.ok) {
        last = { ok: false, status: res.status, reason: res.statusText || 'error' };
        void res.body?.cancel().catch(() => undefined);
        if (res.status !== 429 && res.status < 500) return last;
        continue;
      }
      return { ok: true, data: (await res.json()) as unknown };
    } catch (err: unknown) {
      last = { ok: false, status: 0, reason: err instanceof Error ? `${err.name}: ${err.message}` : String(err) };
    }
  }
  return last;
}

function sourceOf(plan: BrandPlan, date: string): string {
  if (plan.platform === 'gapinc') {
    const cats = plan.sources.map((s) => `${s.gender} ${s.label}`).join(', ');
    return `${plan.host}: Gap Inc. search API listings (${cats}), each product's page and size chart, pulled ${date}; image URLs only, colours sampled from the brand's swatch images`;
  }
  return `${plan.host}/products.json (Shopify), pulled ${date}; image URLs only, colours from the colour names`;
}

function countLine(items: BrandRun['items']): string {
  const counts = new Map<string, number>();
  for (const i of items) counts.set(`${i.gender} ${i.shape}`, (counts.get(`${i.gender} ${i.shape}`) ?? 0) + 1);
  return [...counts].map(([k, n]) => `${k} ${n}`).join(', ');
}

function report(run: BrandRun, perShape: number): void {
  const withChart = run.items.filter((i) => i.sizeChart).length;
  log(`\n== ${run.plan.brand} (${run.plan.key}): ${run.items.length} items from ${run.listed} listed, ${run.tried} tried`);
  if (run.items.length > 0) log(`   ${countLine(run.items)}`);
  log(`   size charts: ${withChart}/${run.items.length}`);
  const short = shortfalls(run, perShape);
  if (short.length > 0) log(`   short of ${perShape}: ${short.join(', ')}`);
  run.notes.slice(0, MAX_LISTED_PROBLEMS).forEach((n) => log(`   note: ${n}`));
  if (run.notes.length > MAX_LISTED_PROBLEMS) log(`   note: ... ${run.notes.length - MAX_LISTED_PROBLEMS} more`);
  run.problems.slice(0, MAX_LISTED_PROBLEMS).forEach((p) => log(`   PROBLEM: ${p}`));
  if (run.problems.length > MAX_LISTED_PROBLEMS) log(`   PROBLEM: ... ${run.problems.length - MAX_LISTED_PROBLEMS} more`);
}

async function writeJson(path: string, data: unknown): Promise<void> {
  const tmp = `${path}.tmp`;
  await writeFile(tmp, `${JSON.stringify(data, null, 1)}\n`, 'utf8');
  await rename(tmp, path);
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

async function writeIndex(outDir: string): Promise<BrandCatalogEntry[]> {
  const entries: BrandCatalogEntry[] = [];
  const uniqlo = indexEntry('uniqlo', 'UNIQLO', '/catalog.json', readJson(resolve(UNIQLO_CATALOG)));
  if (uniqlo) entries.push(uniqlo);
  for (const plan of BRAND_PLANS) {
    const path = join(outDir, `${plan.key}.json`);
    const entry = existsSync(path) ? indexEntry(plan.key, plan.brand, catalogPath(plan.key), readJson(path)) : null;
    if (entry) entries.push(entry);
  }
  const index: BrandCatalogIndex = { generatedAt: new Date().toISOString(), brands: entries };
  await writeJson(join(outDir, 'index.json'), index);
  return entries;
}

async function main(): Promise<number> {
  const args = parseCli();
  await mkdir(args.outDir, { recursive: true });
  if (args.indexOnly) {
    const entries = await writeIndex(args.outDir);
    log(`index: ${entries.map((e) => `${e.brand} ${e.items}`).join(', ')}`);
    return 0;
  }
  const opts: IngestOptions = { perShape: args.perShape, concurrency: args.concurrency, maxPages: 2, triesPerItem: 3 };
  const io = { getJson, importLink: importProduct, log };
  const runs = await Promise.all(args.plans.map((plan) => ingestBrand(plan, io, opts)));
  const date = new Date().toISOString();
  let failed = 0;
  for (const run of runs) {
    report(run, args.perShape);
    if (!run.reachable) {
      failed += 1;
      log(`   ${run.plan.brand} did not answer from this network; its catalogue is left as it was.`);
      log(`   From a home connection: npm run catalog:brands -- --brand ${run.plan.key}`);
      continue;
    }
    if (run.items.length < MIN_ITEMS) {
      failed += 1;
      log(`   only ${run.items.length} items (need ${MIN_ITEMS}); its catalogue is left as it was.`);
      continue;
    }
    if (args.dryRun) continue;
    await writeJson(join(args.outDir, `${run.plan.key}.json`), brandCatalogFile(run.plan, sourceOf(run.plan, date.slice(0, 10)), run.items, date));
    log(`   wrote ${catalogPath(run.plan.key)}`);
  }
  if (args.dryRun) {
    log('\nDry run: nothing written.');
    return failed > 0 ? 1 : 0;
  }
  const entries = await writeIndex(args.outDir);
  log(`\nindex: ${entries.map((e) => `${e.brand} ${e.items}`).join(', ')}`);
  return failed > 0 ? 1 : 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    process.stderr.write(`build-brand-catalogs failed: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  },
);
