#!/usr/bin/env node
// N12: a panel of people x tops through the app's own top pass and the shipped top lock at every size (web/e2e/
// research/panel.ts in headless Chromium on vite dev). Needs VITE_TRYON_URL (our try-on server; one pass per case).
// Usage, from the repo root:  node research/accuracy/panel.mjs <cases.json> <out dir>
//   cases.json: [{ "id", "person": "<file>", "garment": "<file served as the product photo>", "top": { "name",
//   "colour" }, "heightCm", "weightKg" }]. Writes <id>.jpg (as drawn), <id>-<size>.jpg (as shown) and panel.json.
// --relock: no passes; the <id>.jpg of an earlier run are locked again (after a change to the locks).
// The people and garment photos stay out of the repo.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WEB = join(ROOT, 'web');
const require = createRequire(join(WEB, 'package.json'));
const { chromium } = require('playwright');
const { startVite } = await import(join(WEB, 'e2e', 'lib', 'vite.mjs'));

const relock = process.argv.includes('--relock');
const [casesFile, outDir, only] = process.argv.slice(2).filter((a) => a !== '--relock');
if (!casesFile || !outDir) throw new Error('usage: panel.mjs <cases.json> <out dir> [id,id] [--relock]');
if (!relock && !process.env.VITE_TRYON_URL) throw new Error('set VITE_TRYON_URL to our try-on server: a panel would use up the Space allowance');
const cases = JSON.parse(await readFile(casesFile, 'utf8')).filter((c) => !only || only.split(',').includes(c.id));
await mkdir(outDir, { recursive: true });
const decode = (dataUrl) => Buffer.from(dataUrl.split(',')[1], 'base64');
const base = dirname(resolve(casesFile));

const vite = await startVite(WEB);
const proxy = process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } } : {};
const browser = await chromium.launch(proxy);
const summary = [];
try {
  for (const c of cases) {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error('page error', e.message));
    await page.route('**/uniqlo/**', (route) => route.fulfill({ path: resolve(base, c.garment), contentType: 'image/jpeg' }));
    await page.route('**/research-file/person', (route) => route.fulfill({ path: resolve(base, c.person) }));
    // --relock: the try-ons saved by an earlier run, locked again with today's code (no GPU)
    if (relock) await page.route('**/research-file/primed', (route) => route.fulfill({ path: join(resolve(outDir), `${c.id}-primed.jpg`) }));
    if (relock) await page.route('**/research-file/result', (route) => route.fulfill({ path: join(resolve(outDir), `${c.id}.jpg`) }));
    await page.goto(`${vite.url}e2e/eval-page.html`);
    try {
      const r = await page.evaluate(async (input) => (await import('/e2e/research/panel.ts')).panelCase(input), {
        person: '/research-file/person',
        top: c.top,
        heightCm: c.heightCm,
        weightKg: c.weightKg,
        ...(relock ? { result: '/research-file/result' } : {}),
        ...(c.primeHex ? { primeHex: c.primeHex, ...(relock ? { primedResult: '/research-file/primed' } : {}) } : {}),
      });
      if (!relock) await writeFile(join(outDir, `${c.id}.jpg`), decode(r.image));
      if (!relock && r.primed) await writeFile(join(outDir, `${c.id}-primed.jpg`), decode(r.primed));
      if (r.primedPhoto) await writeFile(join(outDir, `${c.id}-primedphoto.png`), decode(r.primedPhoto));
      for (const l of r.locks) if (l.image) await writeFile(join(outDir, `${c.id}-${l.size}.jpg`), decode(l.image));
      const row = { id: c.id, primed: Boolean(r.primed), seconds: r.seconds, landmarks: r.landmarks, tips: r.tips, chart: r.chart, locks: r.locks.map(({ image: _image, ...l }) => l) };
      summary.push(row);
      console.log(`${c.id}: ${r.primed ? 'primed, ' : ''}${r.seconds.toFixed(0)} s, chart ${r.chart}, tips [${r.tips}]`);
      for (const l of row.locks) console.log(`   ${l.size.padEnd(4)} ${l.lock}`);
    } catch (err) {
      summary.push({ id: c.id, error: String(err?.message ?? err).split('\n')[0] });
      console.log(`${c.id}: FAILED ${String(err?.message ?? err).split('\n')[0]}`);
    }
    await page.close();
  }
} finally {
  const set = (k) => summary.reduce((n, r) => n + (r.locks ?? []).filter((l) => (k === 'sides' ? l.sidesCm !== null : l[k])).length, 0);
  const sizes = summary.reduce((n, r) => n + (r.locks ?? []).length, 0);
  console.log(`\nset, of ${sizes} person x size: hem ${set('hem')}, sleeves ${set('sleeves')}, sides ${set('sides')}`);
  await writeFile(join(outDir, 'panel.json'), `${JSON.stringify(summary, null, 2)}\n`);
  await browser.close();
  await vite.close();
}
