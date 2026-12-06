import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { sniffImage } from './imaging.mjs';

const DRESS = JSON.parse(await readFile(new URL('../fixtures/dress-item.json', import.meta.url), 'utf8'));
const BRAND = { key: 'br', name: 'Banana Republic', host: 'bananarepublic.gap.com', proxy: 'br', department: 'Women’s', garment: 'Dresses', shape: 'dress' };
const BRAND_FILE = JSON.parse(await readFile(new URL(`../../public/catalogs/${BRAND.key}.json`, import.meta.url), 'utf8'));
const SIZE_LINE = /^(Your size \S+|Between \S+ and \S+|One size: fits you|Runs small for you|No size chart)$/;

export const OUTFIT = {
  top: { name: 'Crew Neck T-Shirt', color: 'Black' },
  bottom: { name: 'Ultra Stretch Pants', color: 'Beige' },
};
export const BODY = { heightCm: '178', weightKg: '72' };
const DARK_LUMA = 90;
const MIN_DOWNLOAD_BYTES = 10_000;

export const IGNORED_CONSOLE = [
  {
    text: /^INFO: Created TensorFlow Lite XNNPACK delegate for CPU\.$/,
    reason: "MediaPipe's WASM (photos/body.ts) logs this info line to stderr, which Emscripten prints with console.error",
  },
];

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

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

async function waitForTryOn(page, timeoutMs) {
  const front = page.locator('.frames figure.frame').first();
  await page.locator('.frames figure.frame-done, .frames figure.frame-error').first().waitFor({ timeout: timeoutMs });
  const failed = page.locator('.frames figure.frame-error').first();
  if (await failed.count()) throw new Error(`try-on failed: ${(await failed.innerText()).replace(/\s+/g, ' ').trim()}`);
  await page.getByRole('button', { name: 'Try On Again', exact: true }).waitFor({ timeout: 30_000 });
  const note = front.locator('.frame-note');
  if (await note.count()) throw new Error(`partial photo: ${(await note.innerText()).replace(/\s+/g, ' ').trim()}`);
  const img = front.locator('img').first();
  const natural = await img.evaluate((el) => (el.complete ? { w: el.naturalWidth, h: el.naturalHeight } : null));
  if (!natural?.w) throw new Error('the try-on photo did not render');
  const caption = (await front.locator('figcaption .eyebrow').innerText()).replace(/\s+/g, ' ').trim();
  return Object.defineProperty({ caption, shown: natural }, 'front', { value: front, enumerable: false });
}

function checkCaption(caption, want) {
  if (!want.test(caption)) throw new Error(`the caption reads "${caption}", expected ${want}: the top lock did not set what it should`);
  return { caption };
}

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
const ON_SCREEN_IMAGES_LOADED = () =>
  [...document.images].every((img) => {
    const r = img.getBoundingClientRect();
    return img.complete || r.width === 0 || r.bottom <= 0 || r.top >= window.innerHeight;
  });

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
      await page.waitForFunction(ON_SCREEN_IMAGES_LOADED, null, { timeout: IMAGE_WAIT_MS }).catch(() => undefined);
      await page.screenshot({ path: file, fullPage, animations: 'disabled' });
      record.screenshots.push(file);
    } catch (err) {
      record.steps.push({ name: `screenshot ${name}`, ok: false, error: err.message.split('\n')[0] });
    }
  };
}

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

async function checkPoseTips(page, want) {
  const items = page.locator('#you .pose-tips li');
  await items.first().waitFor({ timeout: 30_000 });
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

async function noPageScroll(page) {
  const { scrollHeight, viewport } = await page.evaluate(() => ({ scrollHeight: document.scrollingElement.scrollHeight, viewport: window.innerHeight }));
  if (scrollHeight > viewport + 1) throw new Error(`the page is ${scrollHeight} px tall in a ${viewport} px window: something escapes the panes`);
  return { scrollHeight, viewport };
}

async function shopperPath(page, { step, shot, ctx, record, mocks }) {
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
  const lockCaption = ctx.fixture.lockCaption && ctx.device.space === 'server' ? /\bat size \S+/i : ctx.fixture.lockCaption;
  if (lockCaption) await step('the photo shows the size (hem lock caption)', () => checkCaption(settled.caption, lockCaption));
  record.download = await step('download the photo', () => checkDownload(page, settled.front, { ...ctx, deviceId: ctx.device.id }));
  record.axe.push(await step('axe with the result', () => runAxe(page, 'result')));
  if (ctx.device.fixedLayout) await step('the page itself does not scroll', () => noPageScroll(page));
  await shot('result full page', { full: true });
  if (ctx.fixture.id !== 'standing' || ctx.device.space !== 'mock') return;
  await step('paste a dress link: the dress is the whole outfit', () => wearDress(page, ctx.imaging));
  await shot('dress', { at: '#outfit' });
  await step('try the dress on: one one-pieces pass', () => tryDress(page, ctx, mocks));
  await shot('dress result');
  await step(`choose a brand: ${BRAND.name}, the shopper's department first, Escape closes`, () => openBrand(page, ctx.imaging));
  const brand = await step(`${BRAND.department} ${BRAND.garment.toLowerCase()}: a size on every piece`, () => browseBrand(page));
  record.axe.push(await step('axe on the brand screen', () => runAxe(page, 'brand screen')));
  await shot('brand screen', { here: true });
  await step(`wear a ${BRAND.name} dress from the screen`, () => wearFromBrand(page, brand.first));
  await shot('brand worn', { at: '#outfit' });
  await step(`try the ${BRAND.name} dress on: one one-pieces pass`, () => tryDress(page, ctx, mocks));
  await shot('brand result');
}

async function standInPhotos(page, imaging) {
  const byPhoto = new Map();
  for (const item of BRAND_FILE.items) {
    for (const color of item.colors) for (const url of [color.image, ...(color.alts ?? [])].filter(Boolean)) byPhoto.set(url, { shape: item.shape, hex: color.hex });
    if (item.image && !byPhoto.has(item.image)) byPhoto.set(item.image, { shape: item.shape, hex: item.colors[0]?.hex });
  }
  const drawn = new Map();
  const appOrigin = new URL(page.url()).origin;
  const proxied = `/brand-img/${BRAND.proxy}/`;
  await page.context().route(
    (url) => (url.host === BRAND.host && url.pathname.startsWith('/webcontent/')) || (url.origin === appOrigin && url.pathname.startsWith(proxied)),
    async (route) => {
      const url = new URL(route.request().url());
      const path = url.origin === appOrigin ? `/webcontent/${url.pathname.slice(proxied.length)}` : url.pathname;
      const photo = byPhoto.get(`https://${BRAND.host}${path}`);
      if (!photo) return route.fulfill({ status: 404, body: '' });
      const hex = /^#[0-9a-f]{6}$/i.test(photo.hex ?? '') ? photo.hex : '#8a8a8a';
      const key = `${photo.shape}${hex}`;
      if (!drawn.has(key)) drawn.set(key, await imaging.drawStandIn({ kind: 'garment', shape: photo.shape, hex, width: 300, height: 400 }));
      return route.fulfill({ status: 200, contentType: 'image/jpeg', headers: { 'access-control-allow-origin': '*' }, body: drawn.get(key) });
    },
  );
}

async function openBrand(page, imaging) {
  await standInPhotos(page, imaging);
  const chip = page.locator('#outfit .brand-chips').getByRole('button', { name: BRAND.name, exact: true });
  await chip.click();
  const dialog = page.getByRole('dialog', { name: BRAND.name });
  await dialog.waitFor();
  const department = dialog.getByRole('radiogroup', { name: 'Department' });
  const preferred = (await department.locator('[aria-checked="true"]').innerText()).trim();
  if (preferred !== 'Men’s') throw new Error(`the screen opened on ${preferred}, not the shopper's own (men's) sizing`);
  await department.getByRole('radio', { name: BRAND.department, exact: true }).click();
  await dialog.getByRole('radiogroup', { name: 'Garment' }).getByRole('radio', { name: new RegExp(`^${BRAND.garment} \\d+$`) }).click();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  const focused = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? null);
  if (focused !== BRAND.name) throw new Error(`after Escape the focus is on "${focused}", not the ${BRAND.name} chip`);
  await chip.click();
  await dialog.waitFor();
  return { opened: preferred };
}

async function browseBrand(page) {
  const dialog = page.getByRole('dialog', { name: BRAND.name });
  await page.locator('.brand-backdrop').evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  const chosen = await dialog.locator('[role="radiogroup"] [aria-checked="true"]').allInnerTexts();
  const want = [BRAND.name, BRAND.department, `${BRAND.garment} 8`];
  if (chosen.map((t) => t.replace(/\s+/g, ' ').trim().toLowerCase()).join('|') !== want.join('|').toLowerCase()) {
    throw new Error(`the screen reopened on ${JSON.stringify(chosen)}, not ${JSON.stringify(want)}`);
  }
  const pieces = dialog.locator('.brand-grid .piece');
  const expected = BRAND_FILE.items.filter((i) => i.shape === BRAND.shape && i.gender === 'women');
  await pieces.nth(expected.length - 1).waitFor();
  const names = (await pieces.locator('.piece-name').allInnerTexts()).map((t) => t.trim());
  if (names.join('|') !== expected.map((i) => i.name).join('|')) throw new Error(`the grid shows ${JSON.stringify(names)}, the catalogue ${JSON.stringify(expected.map((i) => i.name))}`);
  const sizes = (await pieces.locator('.piece-size').allInnerTexts()).map((t) => t.trim());
  const bad = sizes.filter((t) => !SIZE_LINE.test(t));
  if (sizes.length !== names.length || bad.length) throw new Error(`size lines ${JSON.stringify(sizes)}`);
  await dialog.locator('.piece-photo img').first().evaluate((img) => (img.complete ? null : new Promise((resolve) => img.addEventListener('load', resolve, { once: true }))));
  const shown = await dialog.locator('.piece-photo img').first().evaluate((img) => ({ src: img.currentSrc, w: img.naturalWidth }));
  if (!shown.w) throw new Error(`the first photo didn't load (${shown.src})`);
  if (!/[?&]imwidth=\d+/.test(shown.src)) throw new Error(`the first photo is the full-size image (${shown.src})`);
  return { pieces: names.length, sizes: [...new Set(sizes)], first: names[0] };
}

async function wearFromBrand(page, name) {
  const dialog = page.getByRole('dialog', { name: BRAND.name });
  await dialog.locator('.brand-grid .piece').filter({ has: page.locator('.piece-name', { hasText: name }) }).first().click();
  await dialog.waitFor({ state: 'detached' });
  const top = page.locator('#outfit .slot-group').nth(0);
  await top.locator('.product .product-name', { hasText: name }).waitFor();
  const meta = (await top.locator('.product-meta').textContent())?.replace(/\s+/g, ' ').trim();
  if (!/^Dress/.test(meta ?? '')) throw new Error(`the worn card reads "${meta}"`);
  const link = (await top.locator('a.uniqlo-link').innerText()).trim();
  if (link !== `View on ${BRAND.name}`) throw new Error(`the card links "${link}"`);
  const notice = (await page.locator('#outfit .brand-row .msg').innerText()).trim();
  if (notice !== `Now wearing ${name} from ${BRAND.name}`) throw new Error(`the rail says "${notice}"`);
  const pasted = (await page.locator('#outfit .paste .msg').innerText()).trim();
  if (/^Added /.test(pasted)) throw new Error(`the paste box still says "${pasted}" after the dress was replaced`);
  const thumb = top.locator('.thumb img');
  await thumb.evaluate((img) => (img.complete ? null : new Promise((resolve) => img.addEventListener('load', resolve, { once: true }))));
  if (!(await thumb.evaluate((img) => img.naturalWidth))) throw new Error('the worn dress has no photo on its card');
  return { card: meta, notice };
}

async function wearDress(page, imaging) {
  const context = page.context();
  const drawn = await imaging.drawStandIn({ kind: 'garment', shape: 'dress', hex: DRESS.item.colors[0].hex, width: 750, height: 1000 });
  await context.route('**/api/product', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(DRESS.item) }));
  await context.route((url) => url.href.startsWith(DRESS.image), (route) => route.fulfill({ status: 200, contentType: 'image/jpeg', headers: { 'access-control-allow-origin': '*' }, body: drawn }));
  const input = page.locator('#outfit .paste-input');
  await input.fill(DRESS.link);
  await input.press('Enter');
  const top = page.locator('#outfit .slot-group').nth(0);
  await top.locator('.product .product-name', { hasText: DRESS.item.name }).waitFor();
  const meta = (await top.locator('.product-meta').textContent())?.replace(/\s+/g, ' ').trim();
  if (!/^Dress/.test(meta ?? '')) throw new Error(`the dress card reads "${meta}"`);
  const covered = page.locator('#outfit .slot-group').nth(1).locator('.slot-covered');
  await covered.waitFor();
  return { card: meta, bottoms: (await covered.innerText()).trim() };
}

async function tryDress(page, ctx, mocks) {
  const before = mocks.space.passes.length;
  await page.getByRole('button', { name: 'Try It On', exact: true }).click();
  await page.locator('.frames figure.frame-working').first().waitFor({ timeout: 30_000 });
  const settled = await waitForTryOn(page, ctx.tryOnTimeoutMs);
  const passes = mocks.space.passes.slice(before).map((p) => p.category);
  if (passes.join(',') !== 'one-pieces') throw new Error(`the dress was sent as ${JSON.stringify(passes)}, expected one one-pieces pass`);
  if (/\bat size\b/i.test(settled.caption)) throw new Error(`the caption "${settled.caption}" claims a locked size for a dress`);
  return { passes, caption: settled.caption };
}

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
    await shopperPath(page, { step: stepper(record, shot), shot, ctx, record, mocks });
  } catch {
  } finally {
    await page.waitForTimeout(250);
    Object.assign(record, seen, { spaceMock: mocks.space, network: mocks.network });
    await context.close();
  }
  record.ok = record.steps.every((s) => s.ok) && record.steps.some((s) => s.name === 'axe with the result');
  return record;
}

export async function writeReport(outDir, report) {
  await mkdir(outDir, { recursive: true });
  const file = join(outDir, 'report.json');
  await writeFile(file, `${JSON.stringify(report, null, 2)}\n`);
  return file;
}
