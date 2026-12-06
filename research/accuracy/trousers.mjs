#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WEB = join(ROOT, 'web');
const require = createRequire(join(WEB, 'package.json'));
const { chromium } = require('playwright');
const { startVite } = await import(join(WEB, 'e2e', 'lib', 'vite.mjs'));

const [casesFile, outDir] = process.argv.slice(2);
if (!casesFile || !outDir) throw new Error('usage: trousers.mjs <cases.json> <twopass out dir>');
const cases = JSON.parse(await readFile(casesFile, 'utf8'));
const base = dirname(resolve(casesFile));
const catalog = JSON.parse(await readFile(join(WEB, 'public', 'catalog.json'), 'utf8'));
const vite = await startVite(WEB);
const browser = await chromium.launch();
const report = [];
try {
  for (const c of cases) {
    const item = catalog.items.find((i) => i.name === c.bottom.name);
    const hex = item.colors.find((x) => x.name === c.bottom.colour).hex;
    const page = await browser.newPage();
    await page.route('**/research-file/person', (route) => route.fulfill({ path: resolve(base, c.person) }));
    await page.route('**/research-file/after', (route) => route.fulfill({ path: join(resolve(outDir), `${c.id}-final.jpg`) }));
    await page.goto(`${vite.url}e2e/eval-page.html`);
    const r = await page.evaluate(async (input) => (await import('/e2e/research/trouserLength.ts')).trouserLength(input), {
      person: '/research-file/person',
      after: '/research-file/after',
      heightCm: c.heightCm,
      hex,
    });
    const sizes = Object.fromEntries(Object.entries(item.sizeChart).map(([s, v]) => [s, v.garment?.inseamCm ?? v.inseamCm]));
    report.push({ id: c.id, inseamCm: c.inseamCm, sizes, ...r });
    console.log(c.id, JSON.stringify({ ...r, col: undefined }));
    await page.close();
  }
} finally {
  await writeFile(join(outDir, 'trousers.json'), `${JSON.stringify(report, null, 1)}\n`);
  await browser.close();
  await vite.close();
}
