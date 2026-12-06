#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const WEB = join(ROOT, 'web');
const require = createRequire(join(WEB, 'package.json'));
const { chromium } = require('playwright');
const { startVite } = await import(join(WEB, 'e2e', 'lib', 'vite.mjs'));

const [casesFile, outRoot, label, onlyPeople, onlyGarments] = process.argv.slice(2);
if (!casesFile || !outRoot || !label) throw new Error('usage: run.mjs <cases.json> <out dir> <label> [person,person] [garment,garment]');
if (!process.env.VITE_TRYON_URL) throw new Error('VITE_TRYON_URL must name the try-on server');
const cases = JSON.parse(await readFile(casesFile, 'utf8'));
const pick = (list, key, only) => (only ? list.filter((c) => only.split(',').includes(c[key])) : list);
const people = pick(cases.people, 'person', onlyPeople);
const garments = pick(cases.garments, 'garment', onlyGarments);
const outDir = join(outRoot, label);
await mkdir(outDir, { recursive: true });
const decode = (dataUrl) => Buffer.from(dataUrl.split(',')[1], 'base64');
const ext = (dataUrl) => (dataUrl.startsWith('data:image/png') ? 'png' : dataUrl.startsWith('data:image/webp') ? 'webp' : 'jpg');

const vite = await startVite(WEB);
const viaProxy = process.env.HTTPS_PROXY;
const browser = await chromium.launch(viaProxy ? { proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } } : {});
const results = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('page error', e.message));
  for (const p of people) await page.route(`**/research-file/person-${p.person}.png`, (route) => route.fulfill({ path: resolve(p.file), contentType: 'image/png' }));
  for (const g of garments) await page.route(`**/research-file/garment-${g.garment}.png`, (route) => route.fulfill({ path: resolve(g.file), contentType: 'image/png' }));
  await page.goto(`${vite.url}e2e/eval-page.html`);
  for (const p of people) {
    for (const g of garments) {
      const id = `${p.person}-${g.garment}`;
      process.stdout.write(`${label} ${id}... `);
      try {
        const r = await page.evaluate(async (input) => (await import('/e2e/research/texturePass.ts')).texturePass(input), {
          person: `/research-file/person-${p.person}.png`,
          garment: `/research-file/garment-${g.garment}.png`,
          category: g.category,
          fabric: g.fabric,
          gridWidth: 832,
        });
        await writeFile(join(outDir, `${id}-result.${ext(r.image)}`), decode(r.image));
        await writeFile(join(outDir, `${id}-raw.${ext(r.raw)}`), decode(r.raw));
        const { image: _image, raw: _raw, ...meta } = r;
        results.push({ id, person: p.person, garment: g.garment, category: g.category, ...meta });
        console.log(`${r.seconds} s, raw ${r.rawSize.join('x')}, detail model ${r.scores.model.detail?.toFixed(2)} full ${r.scores.full.detail?.toFixed(2)} 576 ${r.scores.at576.detail?.toFixed(2)}`);
      } catch (err) {
        console.log(`failed: ${err.message}`);
        results.push({ id, person: p.person, garment: g.garment, category: g.category, error: String(err.message) });
      }
      await writeFile(join(outDir, 'results.json'), `${JSON.stringify({ label, at: new Date().toISOString(), results }, null, 1)}\n`);
    }
  }
} finally {
  await browser.close();
  await vite.close();
}
