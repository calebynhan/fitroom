#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const WEB = join(ROOT, 'web');
const require = createRequire(join(WEB, 'package.json'));
const { chromium } = require('playwright');
const { startVite } = await import(join(WEB, 'e2e', 'lib', 'vite.mjs'));

const [casesFile, outDir, only] = process.argv.slice(2);
if (!casesFile || !outDir) throw new Error('usage: rows.mjs <cases.json> <panel out dir> [id,id]');
const cases = JSON.parse(await readFile(casesFile, 'utf8')).filter((c) => !only || only.split(',').includes(c.id));
const base = dirname(resolve(casesFile));
const out = resolve(outDir);
const vite = await startVite(WEB);
const browser = await chromium.launch();
const report = [];
try {
  for (const c of cases) {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error('page error', e.message));
    const primed = c.primeHex !== undefined;
    await page.route('**/research-file/person', (route) => route.fulfill({ path: resolve(base, c.person) }));
    await page.route('**/research-file/before', (route) => route.fulfill({ path: primed ? join(out, `${c.id}-primedphoto.png`) : resolve(base, c.person) }));
    await page.route('**/research-file/after', (route) => route.fulfill({ path: primed ? join(out, `${c.id}-primed.jpg`) : join(out, `${c.id}.jpg`) }));
    await page.goto(`${vite.url}e2e/eval-page.html`);
    try {
      const r = await page.evaluate(
        async (input) => (await import('/e2e/research/widthWhy.ts')).widthWhy(input),
        { person: '/research-file/person', before: '/research-file/before', after: '/research-file/after', heightCm: c.heightCm },
      );
      report.push({ id: c.id, ...r });
      console.log(`${c.id}: ${r.summary}`);
      if (r.trace) console.log(r.trace.join(' '));
      if (r.ascii) await writeFile(join(out, `${c.id}-why.txt`), r.ascii);
    } catch (err) {
      console.log(`${c.id}: FAILED ${String(err?.message ?? err).split('\n')[0]}`);
    }
    await page.close();
  }
} finally {
  await writeFile(join(out, 'why.json'), `${JSON.stringify(report, null, 2)}\n`);
  await browser.close();
  await vite.close();
}
