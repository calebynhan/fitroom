#!/usr/bin/env node
// N6: one top pass on the real FASHN Space for a standing photo, made by the app's own code (web/e2e/research/
// standingPass.ts in headless Chromium on vite dev). Costs one pass of today's free GPU allowance for this network
// (none with VITE_TRYON_URL: our own server).
// Writes <out>/<name>-result.<ext> (the finished photo), <name>-raw.<ext> (the Space's output for its crop) and
// <name>.json (box, garment, timing).
// Usage, from the repo root:  node research/accuracy/width/standing_pass.mjs <person.png> <out dir> <name>
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const WEB = join(ROOT, 'web');
const require = createRequire(join(WEB, 'package.json'));
const { chromium } = require('playwright');
const { startVite } = await import(join(WEB, 'e2e', 'lib', 'vite.mjs'));
const { OUTFIT } = await import(join(WEB, 'e2e', 'lib', 'flow.mjs'));

const [person, outDir, name] = process.argv.slice(2);
if (!person || !outDir || !name) throw new Error('usage: standing_pass.mjs <person.png> <out dir> <name>');
await mkdir(outDir, { recursive: true });
const decode = (dataUrl) => Buffer.from(dataUrl.split(',')[1], 'base64');
const ext = (dataUrl) => (dataUrl.startsWith('data:image/png') ? 'png' : dataUrl.startsWith('data:image/webp') ? 'webp' : 'jpg');

const vite = await startVite(WEB);
// With VITE_TRYON_URL set the pass runs on our own try-on server (tryon-server/), not the Space; behind HTTPS_PROXY (a
// cloud session) the browser needs the proxy to reach it. GARMENT_FILE: a garment photo on disk, served in place of
// UNIQLO's (their image host refuses cloud sessions); never commit one.
const viaProxy = process.env.VITE_TRYON_URL && process.env.HTTPS_PROXY;
const browser = await chromium.launch(viaProxy ? { proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } } : {});
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('page error', e.message));
  if (process.env.GARMENT_FILE) await page.route('**/uniqlo/**', (route) => route.fulfill({ path: resolve(process.env.GARMENT_FILE), contentType: 'image/jpeg' }));
  await page.route('**/research-file/person', (route) => route.fulfill({ path: resolve(person) }));
  await page.goto(`${vite.url}e2e/eval-page.html`);
  const r = await page.evaluate(async (input) => (await import('/e2e/research/standingPass.ts')).standingPass(input), {
    person: '/research-file/person',
    top: { name: OUTFIT.top.name, colour: OUTFIT.top.color },
  });
  await writeFile(join(outDir, `${name}-result.${ext(r.image)}`), decode(r.image));
  await writeFile(join(outDir, `${name}-raw.${ext(r.raw)}`), decode(r.raw));
  const { image: _image, raw: _raw, ...meta } = r;
  await writeFile(join(outDir, `${name}.json`), `${JSON.stringify({ person: resolve(person), ...meta }, null, 2)}\n`);
  console.log(JSON.stringify(meta));
} finally {
  await browser.close();
  await vite.close();
}
