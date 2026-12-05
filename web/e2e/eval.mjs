#!/usr/bin/env node
// The measurements behind `npm run eval` (repo root: evals/run.mjs) that need the web app's own code: the sizing sweep
// (src/eval/sizingSweep.ts, in Node through vite) and the photo scores (src/eval/photoEval.ts, in headless Chromium on
// vite dev, where the pose model and the hem lock run as they do in the app), on verify's fixtures and outfit.
//
//   node e2e/eval.mjs --out <file.json>     one JSON object { sizing, photo, page }; exit 0 when both ran, 2 if not
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { BODY, IGNORED_CONSOLE, OUTFIT } from './lib/flow.mjs';
import { startVite } from './lib/vite.mjs';

const WEB_DIR = fileURLToPath(new URL('..', import.meta.url));
/** An empty page served by vite dev (not built), so the app's modules load from vite exactly as the app's do. */
const PAGE_PATH = 'e2e/eval-page.html';
/** The pose model's first load (WASM + 5.8 MB) and two hem locks; a few seconds on a laptop. */
const PHOTO_TIMEOUT_MS = 120_000;

async function sizing(server) {
  const [{ parseCatalog }, { sizingSweep }] = await Promise.all([server.ssrLoadModule('/src/catalog/types.ts'), server.ssrLoadModule('/src/eval/sizingSweep.ts')]);
  const catalog = JSON.parse(await readFile(join(WEB_DIR, 'public', 'catalog.json'), 'utf8'));
  return sizingSweep(parseCatalog(catalog));
}

/** Console errors and uncaught exceptions of the eval page; the pose model's info line is not an error. */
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

async function photo(baseUrl) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const seen = watch(page);
    await page.goto(`${baseUrl}${PAGE_PATH}`);
    const input = {
      person: '/e2e/fixtures/person.png',
      result: '/e2e/fixtures/space-result.jpg',
      top: { name: OUTFIT.top.name, colour: OUTFIT.top.color },
      bottom: { name: OUTFIT.bottom.name, colour: OUTFIT.bottom.color },
      heightCm: Number(BODY.heightCm),
      weightKg: Number(BODY.weightKg),
    };
    // page.evaluate has no timeout of its own: a pose model or hem lock that never settles must still end the run
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`the photo scores took over ${PHOTO_TIMEOUT_MS / 1000} s`)), PHOTO_TIMEOUT_MS);
    });
    const scored = page.evaluate(async (args) => (await import('/src/eval/photoEval.ts')).photoEval(args), input);
    const result = await Promise.race([scored, timeout]).finally(() => clearTimeout(timer));
    return { result, page: seen };
  } finally {
    await browser.close();
  }
}

async function main() {
  const { values } = parseArgs({ options: { out: { type: 'string' } } });
  if (!values.out) throw new Error('--out <file.json> is required');
  const app = await startVite(WEB_DIR);
  try {
    const [sweep, shot] = await Promise.all([sizing(app.server), photo(app.url)]);
    await writeFile(values.out, `${JSON.stringify({ sizing: sweep, photo: shot.result, page: shot.page }, null, 2)}\n`);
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
