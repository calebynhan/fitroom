#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { FIXTURES } from './lib/fixtures.mjs';
import { BODY, IGNORED_CONSOLE, OUTFIT } from './lib/flow.mjs';
import { startVite } from './lib/vite.mjs';

const WEB_DIR = fileURLToPath(new URL('..', import.meta.url));
const PAGE_PATH = 'e2e/eval-page.html';
const PHOTO_TIMEOUT_MS = 120_000;
const SCORED = [
  { key: 'photo', fixture: FIXTURES.seated, bottom: true, drawn: true },
  { key: 'standing', fixture: FIXTURES.standing, bottom: false, drawn: false },
];

async function sizing(server) {
  const [{ parseCatalog }, { sizingSweep }] = await Promise.all([server.ssrLoadModule('/src/catalog/types.ts'), server.ssrLoadModule('/src/eval/sizingSweep.ts')]);
  const catalog = JSON.parse(await readFile(join(WEB_DIR, 'public', 'catalog.json'), 'utf8'));
  return sizingSweep(parseCatalog(catalog));
}

async function brands(server) {
  const [{ brandItems, brandSweep }, { BRAND_FIXTURES }, sample] = await Promise.all([
    server.ssrLoadModule('/src/eval/brandSweep.ts'),
    server.ssrLoadModule('/src/eval/brandFixtures.ts'),
    readFile(join(WEB_DIR, 'src', 'eval', 'ansurSample.json'), 'utf8').then(JSON.parse),
  ]);
  return brandSweep(brandItems(BRAND_FIXTURES), sample);
}

function watch(page) {
  const seen = { consoleErrors: [], pageErrors: [] };
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const ignored = IGNORED_CONSOLE.find((rule) => rule.text.test(msg.text()))?.reason ?? null;
    seen.consoleErrors.push({ text: msg.text().slice(0, 500), ...(ignored ? { ignored } : {}) });
  });
  page.on('pageerror', (err) => seen.pageErrors.push(String(err?.stack ?? err).slice(0, 1000)));
  return seen;
}

async function scoreFixture(page, { fixture, bottom, drawn }) {
  const input = {
    person: `/e2e/fixtures/${fixture.person}`,
    result: `/e2e/fixtures/${fixture.result}`,
    top: { name: OUTFIT.top.name, colour: OUTFIT.top.color },
    ...(bottom ? { bottom: { name: OUTFIT.bottom.name, colour: OUTFIT.bottom.color } } : {}),
    heightCm: Number(BODY.heightCm),
    weightKg: Number(BODY.weightKg),
    drawn,
  };
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the photo scores (${fixture.id}) took over ${PHOTO_TIMEOUT_MS / 1000} s`)), PHOTO_TIMEOUT_MS);
  });
  const scored = page.evaluate(async (args) => (await import('/src/eval/photoEval.ts')).photoEval(args), input);
  return Promise.race([scored, timeout]).finally(() => clearTimeout(timer));
}

async function photos(baseUrl) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const seen = watch(page);
    await page.goto(`${baseUrl}${PAGE_PATH}`);
    const scores = {};
    for (const s of SCORED) scores[s.key] = await scoreFixture(page, s);
    return { ...scores, page: seen };
  } finally {
    await browser.close();
  }
}

async function main() {
  const { values } = parseArgs({ options: { out: { type: 'string' } } });
  if (!values.out) throw new Error('--out <file.json> is required');
  const app = await startVite(WEB_DIR);
  try {
    const [sweep, brandRun, shot] = await Promise.all([sizing(app.server), brands(app.server), photos(app.url)]);
    await writeFile(values.out, `${JSON.stringify({ sizing: sweep, brands: brandRun, ...shot }, null, 2)}\n`);
  } finally {
    await app.close();
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(`eval measurements could not run: ${err?.stack ?? err}`);
    process.exit(2);
  },
);
