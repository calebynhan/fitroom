#!/usr/bin/env node
// N12: the app's own front try-on, both passes (web/e2e/research/twoPass.ts in headless Chromium on vite dev), on our
// try-on server, then the shipped top lock at every size. Needs VITE_TRYON_URL (two passes per case).
// Usage, from the repo root:  node research/accuracy/twopass.mjs <cases.json> <out dir> [id,id]
//   cases.json: [{ "id", "person": "<file>", "top": { "name", "colour" }, "bottom": { "name", "colour" }, "heightCm",
//   "weightKg", "garments"?: { "<product number>": "<file>" } }]. Product photos come from "garments" when given, else
//   from verify's drawn stand-ins (web/e2e/fixtures/network/uniqlo). Writes <id>-top.jpg, <id>-final.jpg,
//   <id>-<size>.jpg, <id>-keep.png (what the trousers pass keeps of the top) and twopass.json. The people and garment photos stay out of the repo.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WEB = join(ROOT, 'web');
const require = createRequire(join(WEB, 'package.json'));
const { chromium } = require('playwright');
const { startVite } = await import(join(WEB, 'e2e', 'lib', 'vite.mjs'));

const [casesFile, outDir, only] = process.argv.slice(2);
if (!casesFile || !outDir) throw new Error('usage: twopass.mjs <cases.json> <out dir> [id,id]');
if (!process.env.VITE_TRYON_URL) throw new Error('set VITE_TRYON_URL to our try-on server: two passes a case would use up the Space allowance');
const cases = JSON.parse(await readFile(casesFile, 'utf8')).filter((c) => !only || only.split(',').includes(c.id));
await mkdir(outDir, { recursive: true });
const decode = (dataUrl) => Buffer.from(dataUrl.split(',')[1], 'base64');
const base = dirname(resolve(casesFile));
const standIns = join(WEB, 'e2e', 'fixtures', 'network', 'uniqlo');
const standInFiles = await readdir(standIns);

const vite = await startVite(WEB);
const proxy = process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } } : {};
const browser = await chromium.launch(proxy);
const summary = [];
try {
  for (const c of cases) {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error('page error', e.message));
    await page.route('**/uniqlo/**', (route) => {
      const name = new URL(route.request().url()).pathname.split('/').pop();
      const num = /_(\d{6})_/.exec(name)?.[1];
      const own = num && c.garments?.[num];
      if (own) return route.fulfill({ path: resolve(base, own), contentType: 'image/jpeg' });
      const file = standInFiles.find((f) => f.startsWith(name.replace(/\.jpg$/, '')));
      return file ? route.fulfill({ path: join(standIns, file), contentType: 'image/jpeg' }) : route.fulfill({ status: 404 });
    });
    await page.route('**/research-file/person', (route) => route.fulfill({ path: resolve(base, c.person) }));
    await page.goto(`${vite.url}e2e/eval-page.html`);
    try {
      const r = await page.evaluate(async (input) => (await import('/e2e/research/twoPass.ts')).twoPass(input), {
        person: '/research-file/person',
        top: c.top,
        bottom: c.bottom,
        heightCm: c.heightCm,
        weightKg: c.weightKg,
      });
      await writeFile(join(outDir, `${c.id}-top.jpg`), decode(r.top));
      await writeFile(join(outDir, `${c.id}-final.jpg`), decode(r.final));
      for (const l of r.locks) if (l.image) await writeFile(join(outDir, `${c.id}-${l.size}.jpg`), decode(l.image));
      if (r.diag.keepImage) {
        await writeFile(join(outDir, `${c.id}-keep.png`), decode(r.diag.keepImage));
        delete r.diag.keepImage;
      }
      const row = { id: c.id, seconds: r.seconds, chart: r.chart, diag: r.diag, locks: r.locks.map(({ image: _image, ...l }) => l) };
      summary.push(row);
      console.log(`${c.id}: ${r.seconds.toFixed(0)} s, chart ${r.chart}, ${JSON.stringify(r.diag)}`);
      for (const l of row.locks) console.log(`   ${l.size.padEnd(4)} ${l.lock}`);
    } catch (err) {
      console.error(`${c.id}: failed`, err.message);
      summary.push({ id: c.id, error: err.message });
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  await vite.close();
  await writeFile(join(outDir, 'twopass.json'), JSON.stringify(summary, null, 1));
}
