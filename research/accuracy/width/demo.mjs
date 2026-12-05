#!/usr/bin/env node
// W1: the width lock at several sizes on (a) the e2e fixture try-on and (b) UNIQLO catalogue photos with a synthetic
// "before" (garment repainted grey by demo_before.py). Writes research/accuracy/data/width/demo/<name>_<size>.jpg + demo.json.
// Usage, from the repo root:  node research/accuracy/width/demo.mjs <jobs.json>
//   jobs.json: [{ name, before, after, body (33 landmarks, shares), heightCm, weightKg, sizes: [{ size, garment }] }]
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const WEB = join(ROOT, 'web');
const require = createRequire(join(WEB, 'package.json'));
const { chromium } = require('playwright');
const { startVite } = await import(join(WEB, 'e2e', 'lib', 'vite.mjs'));
const jobs = JSON.parse(await readFile(resolve(process.argv[2]), 'utf8'));
const OUT = join(ROOT, 'research/accuracy/data/width/demo');
await mkdir(OUT, { recursive: true });
const vite = await startVite(WEB);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('page error', e.message));
  await page.route('**/research-file/**', async (route) => {
    const file = decodeURIComponent(new URL(route.request().url()).pathname.replace(/^.*\/research-file\//, ''));
    route.fulfill({ body: await readFile(file), contentType: file.endsWith('.png') ? 'image/png' : 'image/jpeg' });
  });
  await page.goto(`${vite.url}e2e/eval-page.html`);
  const summary = [];
  for (const job of jobs) {
    const input = { ...job, before: `/research-file/${encodeURIComponent(job.before)}`, after: `/research-file/${encodeURIComponent(job.after)}` };
    const r = await page.evaluate(async (inp) => (await import('/e2e/research/widthDemo.ts')).widthDemo(inp), input);
    for (const x of r.results) {
      if (x.image) await writeFile(join(OUT, `${job.name}_${x.size}.jpg`), Buffer.from(x.image.split(',')[1], 'base64'));
      delete x.image;
    }
    summary.push({ name: job.name, ...r });
    console.log(job.name, `measured rows ${r.measured}, cm/px ${r.cmPx?.toFixed(3)}`, r.results.map((x) => `${x.size}: ${x.skipped ?? `${x.movedCm} cm (${x.rows} rows)`}`).join(' | '));
  }
  await writeFile(join(OUT, 'demo.json'), JSON.stringify(summary, null, 1));
} finally {
  await browser.close();
  await vite.close();
}
