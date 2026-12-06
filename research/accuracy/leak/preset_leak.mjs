#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const WEB = join(ROOT, 'web');
const require = createRequire(join(WEB, 'package.json'));
const { chromium } = require('playwright');
const { startVite } = await import(join(WEB, 'e2e', 'lib', 'vite.mjs'));

const [person, outDir, top = 'E422992-000', colour = '09'] = process.argv.slice(2);
if (!person || !outDir) throw new Error('usage: preset_leak.mjs <person.png> <out dir> [catalog id] [colour code]');
if (!process.env.VITE_TRYON_URL) throw new Error('VITE_TRYON_URL must name the try-on server');
const OFFSETS = [0.03, 0.06, 0.17, 0.28];
await mkdir(outDir, { recursive: true });

const slope = (rows) => {
  const pts = rows.filter((r) => r.ownRow !== null && r.drawnRow !== null);
  if (pts.length < 2) return null;
  const mx = pts.reduce((s, r) => s + r.ownRow, 0) / pts.length;
  const my = pts.reduce((s, r) => s + r.drawnRow, 0) / pts.length;
  const cov = pts.reduce((s, r) => s + (r.ownRow - mx) * (r.drawnRow - my), 0);
  const v = pts.reduce((s, r) => s + (r.ownRow - mx) ** 2, 0);
  return Math.round((cov / v) * 100) / 100;
};

const vite = await startVite(WEB);
const browser = await chromium.launch(process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } } : {});
const report = {};
try {
  const page = await browser.newPage();
  await page.route('**/research-file/person.png', (route) => route.fulfill({ path: resolve(person), contentType: 'image/png' }));
  await page.route(/\/uniqlo\//, async (route) => route.fulfill({ response: await route.fetch({ url: new URL(route.request().url()).pathname.replace(/^\/uniqlo\//, 'https://image.uniqlo.com/'), timeout: 30000 }) }));
  await page.goto(`${vite.url}e2e/eval-page.html`);
  for (const preset of [false, true]) {
    const label = preset ? 'preset' : 'as photographed';
    const r = await page.evaluate(async (input) => (await import('/e2e/research/presetLeak.ts')).presetLeak(input), { person: '/research-file/person.png', top: { id: top, colour }, offsets: OFFSETS, preset });
    for (const row of r.rows) {
      await writeFile(join(outDir, `${preset ? 'preset' : 'plain'}_${row.offset}.png`), Buffer.from(row.image.split(',')[1], 'base64'));
      await writeFile(join(outDir, `${preset ? 'preset' : 'plain'}_${row.offset}_sent.png`), Buffer.from(row.sent.split(',')[1], 'base64'));
    }
    const rows = r.rows.map(({ image, sent, ...rest }) => rest);
    report[label] = { neutralRow: r.neutralRow, rows, leak: slope(rows) };
    console.log(label, 'leak', report[label].leak, rows.map((x) => `${x.ownRow}->${x.sentRow}->${x.drawnRow}`).join('  '));
  }
} finally {
  await browser.close();
  await vite.close();
}
await writeFile(join(outDir, 'report.json'), JSON.stringify(report, null, 1));
