// The shopper's path on one device with one fixture (fixtures.mjs): open FitRoom, add the front photo, 178 cm / 72 kg,
// wear the black Crew Neck T-Shirt and beige Ultra Stretch Pants, try them on, download the photo. Each step is timed and
// recorded; the first failure stops this device (later steps depend on it) with a screenshot of where it stopped.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { sniffImage } from './imaging.mjs';

export const OUTFIT = {
  top: { name: 'Crew Neck T-Shirt', color: 'Black' },
  bottom: { name: 'Ultra Stretch Pants', color: 'Beige' },
};
export const BODY = { heightCm: '178', weightKg: '72' };
const DARK_LUMA = 90;
const MIN_DOWNLOAD_BYTES = 10_000;

/**
 * Console errors that are not errors, each with why. Still listed in report.json (`ignored: <reason>`), never counted.
 */
export const IGNORED_CONSOLE = [
  {
    text: /^INFO: Created TensorFlow Lite XNNPACK delegate for CPU\.$/,
    reason: "MediaPipe's WASM (photos/body.ts) logs this info line to stderr, which Emscripten prints with console.error",
  },
];

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Console errors, uncaught exceptions, failed requests and dialogs of one page. */
function watch(page, appOrigin) {
  const seen = { consoleErrors: [], pageErrors: [], failedRequests: [], dialogs: [] };
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const where = msg.location();
    const text = msg.text();
    const ignored = IGNORED_CONSOLE.find((rule) => rule.text.test(text))?.reason ?? null;
    seen.consoleErrors.push({ text: text.slice(0, 500), url: where?.url || null, line: where?.lineNumber ?? null, ...(ignored ? { ignored } : {}) });
  });
  page.on('pageerror', (err) => seen.pageErrors.push(String(err?.stack ?? err).slice(0, 800)));
  page.on('requestfailed', (req) => {
    const failure = req.failure()?.errorText ?? 'failed';
    if (/ERR_ABORTED|cancelled|Load request cancelled/i.test(failure) && req.resourceType() === 'media') return;
    seen.failedRequests.push({ url: req.url().slice(0, 300), method: req.method(), failure, sameOrigin: req.url().startsWith(appOrigin) });
  });
  page.on('response', (res) => {
    if (res.status() < 400) return;
    seen.failedRequests.push({ url: res.url().slice(0, 300), method: res.request().method(), failure: `HTTP ${res.status()}`, sameOrigin: res.url().startsWith(appOrigin) });
  });
  page.on('dialog', (dialog) => {
    seen.dialogs.push({ type: dialog.type(), message: dialog.message().slice(0, 300) });
    void dialog.dismiss().catch(() => undefined);
  });
  return seen;
}

async function runAxe(page, label) {
  const result = await new AxeBuilder({ page }).analyze();
  return {
    label,
    url: result.url,
    passes: result.passes.length,
    incomplete: result.incomplete.length,
    violations: result.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      helpUrl: v.helpUrl,
      nodes: v.nodes.slice(0, 5).map((n) => ({ target: n.target.join(' '), summary: n.failureSummary?.slice(0, 300) ?? null })),
      nodeCount: v.nodes.length,
    })),
  };
}

/** Picks `want.name` for `slot` (from "Other tops/bottoms" when another item is worn), then the colour. */
async function wear(page, slot, want) {
  const group = page.locator('#outfit .slot-group').nth(slot === 'top' ? 0 : 1);
  const worn = (await group.locator('.product .product-name').first().textContent())?.trim();
  if (worn !== want.name) {
    await group.locator('details.alternates > summary').click();
    const option = group.locator('ul button').filter({ has: page.locator('.alt-name', { hasText: new RegExp(`^${want.name}$`) }) });
    await option.click();
    await group.locator('.product .product-name', { hasText: new RegExp(`^${want.name}$`) }).waitFor();
  }
  const swatch = page.getByRole('radiogroup', { name: `${want.name} colour`, exact: true }).getByRole('radio', { name: want.color, exact: true });
  await swatch.click();
  if ((await swatch.getAttribute('aria-checked')) !== 'true') throw new Error(`${want.name}: ${want.color} is not selected after clicking it`);
  const meta = (await group.locator('.product-meta').textContent())?.replace(/\s+/g, ' ').trim();
  return { item: want.name, color: want.color, card: meta };
}

async function typeMeasure(page, label, value) {
  const box = page.getByRole('textbox', { name: label, exact: true });
  await box.fill(value);
  await box.press('Enter');
  await page.waitForFunction(([l, v]) => document.querySelector(`input[aria-label="${l}"]`)?.value === v, [label, value]);
  if ((await box.getAttribute('aria-invalid')) === 'true') throw new Error(`${label}: ${value} was refused`);
}

/** The front frame once the try-on settled: done (photo + Download) or failed (its message). */
async function waitForTryOn(page, timeoutMs) {
  const front = page.locator('.frames figure.frame').first();
  await page.locator('.frames figure.frame-done, .frames figure.frame-error').first().waitFor({ timeout: timeoutMs });
  const failed = page.locator('.frames figure.frame-error').first();
  if (await failed.count()) throw new Error(`try-on failed: ${(await failed.innerText()).replace(/\s+/g, ' ').trim()}`);
  // the header button reads "Try On Again" once nothing is developing (the hem lock finishes after the frame)
  await page.getByRole('button', { name: 'Try On Again', exact: true }).waitFor({ timeout: 30_000 });
  const note = front.locator('.frame-note');
  if (await note.count()) throw new Error(`partial photo: ${(await note.innerText()).replace(/\s+/g, ' ').trim()}`);
  const img = front.locator('img').first();
  const natural = await img.evaluate((el) => (el.complete ? { w: el.naturalWidth, h: el.naturalHeight } : null));
  if (!natural?.w) throw new Error('the try-on photo did not render');
  const caption = (await front.locator('figcaption .eyebrow').innerText()).replace(/\s+/g, ' ').trim();
  // `front` is not enumerable: the step's detail goes into report.json
  return Object.defineProperty({ caption, shown: natural }, 'front', { value: front, enumerable: false });
}

/** The frame's caption says the photo shows the size (the hem lock and the rest ran on the try-on), as `want` reads. */
function checkCaption(caption, want) {
  if (!want.test(caption)) throw new Error(`the caption reads "${caption}", expected ${want}: the top lock did not set what it should`);
  return { caption };
}

/** The download: the photo's own size, a real image, and the fixture's chest patch dark (the black tee). */
async function checkDownload(page, front, { imaging, outDir, deviceId, photoSize, fixture }) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), front.locator('a.frame-dl').click()]);
  const name = download.suggestedFilename();
  const failure = await download.failure();
  if (failure) throw new Error(`download failed: ${failure}`);
  const saved = join(outDir, `${deviceId}-download-${name}`);
  await download.saveAs(saved);
  const bytes = await readFile(saved);
  const info = await imaging.inspect(bytes, fixture.chest);
  const detail = { name, file: saved, bytes: bytes.length, type: info.type, width: info.width, height: info.height, chestLuma: info.patchLuma };
  const ext = name.split('.').pop();
  const extType = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[ext];
  if (!/^fitroom-front\.(jpg|png|webp)$/.test(name)) throw new Error(`unexpected download name ${name}`);
  if (!info.type || sniffImage(bytes) !== extType) throw new Error(`${name} is ${info.type ?? 'not an image'}`);
  if (bytes.length < MIN_DOWNLOAD_BYTES) throw new Error(`${name} is only ${bytes.length} bytes`);
  if (info.width !== photoSize.width || info.height !== photoSize.height) {
    throw new Error(`${name} is ${info.width}x${info.height}, the photo is ${photoSize.width}x${photoSize.height}`);
  }
  if (info.patchLuma >= DARK_LUMA) throw new Error(`${name}: the chest is not dark (luma ${info.patchLuma}), so the black tee isn't in it`);
  return detail;
}

const IMAGE_WAIT_MS = 8_000;
/** In the page: every image on screen has finished loading (or failed). */
const ON_SCREEN_IMAGES_LOADED = () =>
  [...document.images].every((img) => {
    const r = img.getBoundingClientRect();
    return img.complete || r.width === 0 || r.bottom <= 0 || r.top >= window.innerHeight;
  });

/**
 * Screenshots of the viewport with `at` (a selector) scrolled to the top, or the top of the page; `full` = the whole page
 * from the top, only where the page itself scrolls (phones; on desktop the panes scroll inside a fixed-height page).
 * Finite animations are finished first, so a new photo isn't caught halfway through its fade-in.
 */
function shooter(page, outDir, deviceId, record) {
  let count = 0;
  return async (name, { at = null, full = false, here = false } = {}) => {
    count += 1;
    const file = join(outDir, `${deviceId}-${String(count).padStart(2, '0')}-${slug(name)}.png`);
    try {
      if (at) await page.locator(at).first().evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
      else if (!here) await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      const fullPage = full && (await page.evaluate(() => document.scrollingElement.scrollHeight > window.innerHeight + 1));
      if (full && !fullPage) return;
      // a product photo whose colour just changed shows the old picture until the new one has loaded
      await page.waitForFunction(ON_SCREEN_IMAGES_LOADED, null, { timeout: IMAGE_WAIT_MS }).catch(() => undefined);
      await page.screenshot({ path: file, fullPage, animations: 'disabled' });
      record.screenshots.push(file);
    } catch (err) {
      record.steps.push({ name: `screenshot ${name}`, ok: false, error: err.message.split('\n')[0] });
    }
  };
}

/** Runs `fn` as a named, timed step; a failure is recorded with a screenshot of where it stopped, then rethrown. */
function stepper(record, shot) {
  return async (name, fn) => {
    const started = Date.now();
    try {
      const detail = await fn();
      record.steps.push({ name, ok: true, ms: Date.now() - started, ...(detail ? { detail } : {}) });
      return detail;
    } catch (err) {
      record.steps.push({ name, ok: false, ms: Date.now() - started, error: err.message.split('\n')[0] });
      await shot(`failed ${name}`, { here: true });
      throw err;
    }
  };
}

async function openApp(page, baseUrl) {
  await page.goto(baseUrl, { waitUntil: 'load' });
  await page.locator('#outfit .product-name').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  // and painted: WebKit once returned a fully transparent start screenshot with the page laid out but no frame drawn
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function addPhoto(page, photoPath) {
  await page.locator('#you .photo-tile input[type=file]').first().setInputFiles(photoPath);
  await page.locator('#you .photo-drop.filled img').first().waitFor();
  const error = page.locator('#you .photo-tile .msg.error');
  if (await error.count()) throw new Error(await error.first().innerText());
  const warning = page.locator('#you .photo-tile .msg.warn');
  return { warning: (await warning.count()) ? await warning.first().innerText() : null };
}

/** The tips under the photo tiles once the pose model has read the photo: exactly the fixture's, in order. */
async function checkPoseTips(page, want) {
  const items = page.locator('#you .pose-tips li');
  await items.first().waitFor({ timeout: 30_000 }); // the pose model's first load
  const tips = (await items.allInnerTexts()).map((t) => t.trim());
  if (tips.length !== want.length || want.some((re, i) => !re.test(tips[i]))) {
    throw new Error(`pose tips ${JSON.stringify(tips)}, expected ${want.map(String).join(', ')}`);
  }
  return { tips };
}

async function enterBody(page) {
  await page.getByRole('radiogroup', { name: 'Units', exact: true }).getByRole('radio', { name: 'cm · kg' }).click();
  await typeMeasure(page, 'Height in cm', BODY.heightCm);
  await typeMeasure(page, 'Weight in kg', BODY.weightKg);
  const advice = (await page.locator('#outfit .size-note').first().innerText()).trim();
  if (/Add your height and weight/.test(advice)) throw new Error('no size advice after height and weight');
  return { advice };
}

/** A one-screen layout whose panes scroll: anything that makes the page taller leaves blank space to scroll into. */
async function noPageScroll(page) {
  const { scrollHeight, viewport } = await page.evaluate(() => ({ scrollHeight: document.scrollingElement.scrollHeight, viewport: window.innerHeight }));
  if (scrollHeight > viewport + 1) throw new Error(`the page is ${scrollHeight} px tall in a ${viewport} px window: something escapes the panes`);
  return { scrollHeight, viewport };
}

/** The shopper's path, step by step (each one needs the one before). */
async function shopperPath(page, { step, shot, ctx, record }) {
  await step('open the app', () => openApp(page, ctx.baseUrl));
  await shot('start');
  record.axe.push(await step('axe on the start page', () => runAxe(page, 'start')));
  await step('add the front photo', () => addPhoto(page, ctx.photoPath));
  await step('enter 178 cm / 72 kg', () => enterBody(page));
  await step('pose tips under the photo', () => checkPoseTips(page, ctx.fixture.poseTips));
  await shot('photo', { at: '#you' });
  await shot('measurements', { at: '#measure' });
  await step('wear the black Crew Neck T-Shirt and beige Ultra Stretch Pants', async () => ({
    top: await wear(page, 'top', OUTFIT.top),
    bottom: await wear(page, 'bottom', OUTFIT.bottom),
  }));
  await shot('outfit', { at: '#outfit' });
  const settled = await step('try it on', async () => {
    await page.getByRole('button', { name: 'Try It On', exact: true }).click();
    await page.locator('.frames figure.frame-working').first().waitFor({ timeout: 30_000 });
    await shot('developing');
    return waitForTryOn(page, ctx.tryOnTimeoutMs);
  });
  await shot('result');
  // on our own server the model draws its own photo, not the fixture's: which locks apply is its to say, so only
  // that a size was set
  const lockCaption = ctx.fixture.lockCaption && ctx.device.space === 'server' ? /\bat size \S+/i : ctx.fixture.lockCaption;
  if (lockCaption) await step('the photo shows the size (hem lock caption)', () => checkCaption(settled.caption, lockCaption));
  record.download = await step('download the photo', () => checkDownload(page, settled.front, { ...ctx, deviceId: ctx.device.id }));
  record.axe.push(await step('axe with the result', () => runAxe(page, 'result')));
  if (ctx.device.fixedLayout) await step('the page itself does not scroll', () => noPageScroll(page));
  await shot('result full page', { full: true });
}

/**
 * Runs the path on one device. `ctx`: { browser, device, fixture (fixtures.mjs), baseUrl, outDir, imaging, photoPath,
 * photoSize, tryOnTimeoutMs, prepare(context) -> { space, network } (the mocks' logs, null when not mocked) }. Returns
 * the device's part of report.json (never throws for a failed check).
 */
export async function runDevice(ctx) {
  const { browser, device, baseUrl, outDir } = ctx;
  const record = { id: device.id, label: device.label, browser: device.browser, fixture: ctx.fixture.id, space: device.space, ok: false, steps: [], screenshots: [], axe: [] };
  const context = await browser.newContext({ ...device.options, acceptDownloads: true, locale: 'en-US', timezoneId: 'America/Los_Angeles' });
  context.setDefaultTimeout(15_000);
  const mocks = await ctx.prepare(context);
  const page = await context.newPage();
  const seen = watch(page, new URL(baseUrl).origin);
  const shot = shooter(page, outDir, device.id, record);
  try {
    await shopperPath(page, { step: stepper(record, shot), shot, ctx, record });
  } catch {
    // recorded by the step; the rest of this device's path is skipped
  } finally {
    await page.waitForTimeout(250); // let late console messages arrive
    Object.assign(record, seen, { spaceMock: mocks.space, network: mocks.network });
    await context.close();
  }
  record.ok = record.steps.every((s) => s.ok) && record.steps.some((s) => s.name === 'axe with the result');
  return record;
}

/** Writes report.json and returns its path. */
export async function writeReport(outDir, report) {
  await mkdir(outDir, { recursive: true });
  const file = join(outDir, 'report.json');
  await writeFile(file, `${JSON.stringify(report, null, 2)}\n`);
  return file;
}
