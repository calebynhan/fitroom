#!/usr/bin/env node
// W1: pose landmarks + person mask for every photo in research/accuracy/data/width/photos.json, with the app's own
// MediaPipe model in headless Chromium (web/e2e/research/poseMask.ts). Writes pose.json and masks/<file>.png.
// Usage, from the repo root:  node research/accuracy/width/pose.mjs [photos.json]
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const WEB = join(ROOT, 'web');
const require = createRequire(join(WEB, 'package.json'));
const { chromium } = require('playwright');
const { startVite } = await import(join(WEB, 'e2e', 'lib', 'vite.mjs'));

const list = resolve(process.argv[2] ?? join(ROOT, 'research/accuracy/data/width/photos.json'));
const dir = dirname(list);
const photos = JSON.parse(await readFile(list, 'utf8'));
await mkdir(join(dir, 'masks'), { recursive: true });
const vite = await startVite(WEB);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route('**/research-photo/**', async (route) => {
    const file = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop());
    route.fulfill({ body: await readFile(join(dir, 'photos', file)), contentType: 'image/jpeg' });
  });
  await page.goto(`${vite.url}e2e/eval-page.html`);
  const out = {};
  for (const p of photos) {
    const r = await page.evaluate(async (u) => (await import('/e2e/research/poseMask.ts')).poseMask(u), `/research-photo/${encodeURIComponent(p.file)}`);
    if (!r) { out[p.file] = null; continue; }
    await writeFile(join(dir, 'masks', p.file.replace(/\.jpg$/, '.png')), Buffer.from(r.mask.split(',')[1], 'base64'));
    out[p.file] = { w: r.w, h: r.h, pts: r.pts };
  }
  await writeFile(join(dir, 'pose.json'), JSON.stringify(out));
  console.log(`${Object.values(out).filter(Boolean).length}/${photos.length} with a pose -> ${join(dir, 'pose.json')}`);
} finally {
  await browser.close();
  await vite.close();
}
