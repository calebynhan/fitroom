#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { startVite } from './lib/vite.mjs';

const WEB_DIR = fileURLToPath(new URL('..', import.meta.url));
const PAGE_PATH = 'e2e/eval-page.html';
const FILES = '/truth-files/';
const UPSTREAM = [
  [/^\/uniqlo\//, 'https://image.uniqlo.com/'],
  [/^\/brand-img\/br\//, 'https://bananarepublic.gap.com/webcontent/'],
  [/^\/brand-img\/gap\//, 'https://www.gap.com/webcontent/'],
  [/^\/brand-img\/oldnavy\//, 'https://oldnavy.gap.com/webcontent/'],
  [/^\/brand-img\/athleta\//, 'https://athleta.gap.com/webcontent/'],
];
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const CASE_TIMEOUT_MS = 10 * 60_000;

export function truthDir(given) {
  return resolve(given ?? process.env.FITROOM_TRUTH ?? join(WEB_DIR, '..', '..', 'fitroom-truth'));
}

export function itemKey(spec) {
  return String(spec.id ?? spec.url).replace(/^https?:\/\//, '').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 120);
}

export function parseManifest(raw) {
  const problems = [];
  const people = Array.isArray(raw?.people) ? raw.people : [];
  if (!people.length) problems.push('truth.json lists no people');
  people.forEach((p, i) => {
    const at = `people[${i}]${p?.id ? ` (${p.id})` : ''}`;
    if (typeof p?.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(p.id)) problems.push(`${at}: id must be 1-40 letters, digits, - or _`);
    if (!(p?.heightCm >= 120 && p?.heightCm <= 230)) problems.push(`${at}: heightCm 120-230`);
    if (!(p?.weightKg >= 30 && p?.weightKg <= 250)) problems.push(`${at}: weightKg 30-250`);
    if (typeof p?.base !== 'string') problems.push(`${at}: base (the photo in their own clothes) is required`);
    (Array.isArray(p?.items) ? p.items : []).forEach((it, j) => {
      const iat = `${at}.items[${j}]`;
      if (typeof it?.url !== 'string' && typeof it?.id !== 'string') problems.push(`${iat}: url (a product link) or id (a catalog id)`);
      if (!it?.photos || typeof it.photos !== 'object' || !Object.keys(it.photos).length) problems.push(`${iat}: photos { size: file } is required`);
      if (it?.fits !== undefined && it.fits !== null && typeof it.fits !== 'string') problems.push(`${iat}: fits is the size that fit, or null`);
    });
  });
  return { people, problems };
}

function inside(dir, rel) {
  const file = resolve(dir, rel);
  if (!file.startsWith(dir + sep)) throw new Error(`${rel} is outside the ground-truth folder`);
  return file;
}

async function loadItem(dir, spec, appUrl, collect) {
  const file = join(dir, 'cache', 'items', `${itemKey(spec)}.json`);
  if (existsSync(file)) return JSON.parse(await readFile(file, 'utf8'));
  if (spec.id && !spec.url) {
    const catalog = JSON.parse(await readFile(join(WEB_DIR, 'public', 'catalog.json'), 'utf8'));
    const item = catalog.items.find((i) => i.id === spec.id);
    if (item) return item;
    throw new Error(`${spec.id} is not in catalog.json: give its url instead`);
  }
  if (!collect) throw new Error(`${spec.url}: not fetched yet (run with --collect)`);
  const res = await fetch(`${appUrl}api/product`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: spec.url }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${spec.url}: ${body.error ?? `HTTP ${res.status}`}`);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(body, null, 1)}\n`);
  return body;
}

function colourOf(item, spec) {
  if (spec.color && item.colors.some((c) => c.code === spec.color)) return spec.color;
  const named = spec.color && item.colors.find((c) => c.name.toLowerCase() === String(spec.color).toLowerCase());
  return named?.code ?? item.colors[0].code;
}

async function serveFiles(page, dir) {
  await page.route(`**${FILES}**`, async (route) => {
    const rel = decodeURIComponent(new URL(route.request().url()).pathname.slice(FILES.length));
    try {
      const file = inside(dir, rel);
      await route.fulfill({ body: await readFile(file), contentType: MIME[extname(file).toLowerCase()] ?? 'application/octet-stream' });
    } catch {
      await route.fulfill({ status: 404, body: 'not found' });
    }
  });
  await page.route(/\/(uniqlo|brand-img)\//, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const hit = UPSTREAM.find(([re]) => re.test(path));
    if (!hit) return route.fallback();
    const res = await route.fetch({ url: path.replace(hit[0], hit[1]), timeout: 30_000 });
    await route.fulfill({ response: res });
  });
}

const within = (promise, what) =>
  Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`${what} took over ${CASE_TIMEOUT_MS / 60_000} min`)), CASE_TIMEOUT_MS))]);

export async function runTruth({ dir, collect = false, log = () => undefined }) {
  const raw = JSON.parse(await readFile(join(dir, 'truth.json'), 'utf8'));
  const { people, problems } = parseManifest(raw);
  if (problems.length) throw new Error(`truth.json:\n  ${problems.join('\n  ')}`);
  if (collect && !process.env.VITE_TRYON_URL) throw new Error('--collect sends the photos to a try-on server: set VITE_TRYON_URL to our own (tryon-server/README.md). The public Space is never used for ground truth.');
  const app = await startVite(WEB_DIR);
  const proxy = process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } } : {};
  const browser = await chromium.launch(proxy);
  const cases = [];
  const skipped = [];
  try {
    const page = await browser.newPage();
    page.on('pageerror', (err) => log(`page error: ${String(err).slice(0, 300)}`));
    await serveFiles(page, dir);
    await page.goto(`${app.url}${PAGE_PATH}`);
    for (const person of people) {
      inside(dir, person.base);
      for (const spec of person.items ?? []) {
        const label = `${person.id} x ${spec.url ?? spec.id}`;
        try {
          const item = await loadItem(dir, spec, app.url, collect);
          const color = colourOf(item, spec);
          const stem = join('cache', 'tryon', `${person.id}__${itemKey(spec)}__${color}`);
          const saved = ['.jpg', '.png', '.webp'].find((ext) => existsSync(inside(dir, `${stem}${ext}`)));
          let tryonRel = `${stem}${saved ?? '.jpg'}`;
          if (!saved) {
            if (!collect) throw new Error('no try-on yet (run with --collect)');
            log(`${label}: trying on (${item.name}, ${color})...`);
            const t0 = Date.now();
            const shown = await within(page.evaluate(async (a) => (await import('/src/eval/truthRun.ts')).tryOnTruth(a.base, a.item, a.color), { base: `${FILES}${person.base}`, item, color }), label);
            const ext = { 'image/png': '.png', 'image/webp': '.webp' }[shown.slice(5, shown.indexOf(';'))] ?? '.jpg';
            tryonRel = `${stem}${ext}`;
            const tryonFile = inside(dir, tryonRel);
            await mkdir(dirname(tryonFile), { recursive: true });
            await writeFile(tryonFile, Buffer.from(shown.split(',')[1], 'base64'));
            log(`${label}: ${Math.round((Date.now() - t0) / 1000)} s`);
          }
          const photos = Object.fromEntries(Object.entries(spec.photos).map(([size, rel]) => (inside(dir, rel), [size, `${FILES}${rel}`])));
          const input = { person, base: `${FILES}${person.base}`, item, color, fits: spec.fits ?? null, tryon: `${FILES}${tryonRel.split(sep).join('/')}`, photos };
          const scored = await within(page.evaluate(async (a) => (await import('/src/eval/truthRun.ts')).scoreTruth(a), input), label);
          for (const note of scored.notes) log(`${label}: ${note}`);
          cases.push(scored);
        } catch (err) {
          const why = err instanceof Error ? err.message.split('\n')[0] : String(err);
          log(`${label}: skipped, ${why}`);
          skipped.push({ case: label, why });
        }
      }
    }
    const brands = await page.evaluate(async (c) => (await import('/src/eval/truth.ts')).truthByBrand(c), cases);
    return { cases, brands, skipped };
  } finally {
    await browser.close();
    await app.close();
  }
}

async function main() {
  const { values } = parseArgs({ options: { dir: { type: 'string' }, collect: { type: 'boolean', default: false }, out: { type: 'string' } } });
  const dir = truthDir(values.dir);
  if (!existsSync(join(dir, 'truth.json'))) throw new Error(`no truth.json in ${dir} (docs/ground-truth.md)`);
  const result = await runTruth({ dir, collect: values.collect, log: (s) => console.log(s) });
  const text = `${JSON.stringify(result, null, 2)}\n`;
  if (values.out) await writeFile(values.out, text);
  else console.log(text);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    () => process.exit(0),
    (err) => {
      console.error(`ground truth could not run: ${err?.message ?? err}`);
      process.exit(2);
    },
  );
}
