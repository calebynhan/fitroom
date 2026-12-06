import { readFile } from 'node:fs/promises';
import { runAxe, shooter, watch } from './flow.mjs';
import { RACK_GATES, RACK_JOURNEY, RACK_REQUIRED, RACK_STEPS } from './rack-journey.mjs';
import { screenWords, wordBudget } from './words.mjs';

const DESIGN = JSON.parse(await readFile(new URL('../fixtures/rack-design.json', import.meta.url), 'utf8'));
const APP = '.rk-app';

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function waysForward() {
  const app = document.querySelector('.rk-app');
  if (!app) return [];
  const shown = (el) => {
    if (typeof el.checkVisibility === 'function') return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const controls = app.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=link]');
  return [...controls]
    .filter((el) => !el.closest('header, [data-back]') && !['tab', 'radio', 'switch'].includes(el.getAttribute('role') ?? ''))
    .filter((el) => !el.hasAttribute('aria-pressed') && !el.disabled && el.getAttribute('aria-disabled') !== 'true' && !el.closest('[inert], [aria-hidden="true"]'))
    .filter((el) => shown(el.type === 'file' ? (el.closest('label') ?? el) : el))
    .map((el) => (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.type || el.tagName).replace(/\s+/g, ' ').trim().slice(0, 60));
}

export function checkScreen(kind, screen, words, ways) {
  const design = DESIGN.words[kind][screen].count;
  const budget = wordBudget(design);
  const problems = [];
  if (words.count > budget) problems.push(`${words.count} words on screen, the design has ${design} (at most ${budget}): ${words.words.join(' ')}`);
  if (ways.length === 0) problems.push('no way forward: nothing on screen to tap but the header and Back');
  return { design, budget, problems };
}

export function firstPhotoProblems({ taps, seconds, mocked }) {
  const problems = [];
  if (taps > DESIGN.tapsToFirstPhoto) problems.push(`${taps} taps to the first photo, the design takes ${DESIGN.tapsToFirstPhoto}`);
  if (mocked && seconds > RACK_GATES.firstResultS) problems.push(`the first result took ${seconds} s, at most ${RACK_GATES.firstResultS} s with the mocked server`);
  return problems;
}

export function arrivalProblems({ arrivals, pieces, passMs, mocked, maxAtOnce }) {
  const problems = [];
  const order = arrivals.map((a) => a.name);
  if (order.join(' | ') !== pieces.join(' | ')) problems.push(`results arrived as ${order.join(', ') || 'nothing'}, the rack's order is ${pieces.join(', ')}`);
  const gap = (RACK_GATES.arrivalGapShare * passMs) / 1000;
  for (let i = 1; i < arrivals.length; i += 1) {
    const apart = arrivals[i].s - arrivals[i - 1].s;
    if (mocked && apart < gap) problems.push(`${arrivals[i].name} arrived ${apart.toFixed(1)} s after ${arrivals[i - 1].name}: not one by one`);
  }
  if (maxAtOnce !== null && maxAtOnce > RACK_GATES.maxPassesAtOnce) problems.push(`${maxAtOnce} try-ons ran at once, at most ${RACK_GATES.maxPassesAtOnce}`);
  return problems;
}

async function measure(page, j, screen) {
  await page.evaluate(() => document.fonts.ready);
  const words = await page.evaluate(screenWords, APP);
  const ways = await page.evaluate(waysForward);
  const { design, budget, problems } = checkScreen(j.kind, screen, words, ways);
  j.rack.words[screen] = { count: words.count, design, budget, words: words.words.join(' ') };
  j.rack.waysForward[screen] = ways;
  if (problems.length) throw new Error(`${screen}: ${problems.join('; ')}`);
  return { words: words.count, budget, waysForward: ways.length };
}

async function view(page, name, timeout) {
  await need(page.locator(`${APP}[data-view="${name}"]`), `the ${name} view`, timeout);
}

async function need(locator, what, timeout) {
  try {
    await locator.first().waitFor({ timeout });
  } catch {
    throw new Error(`${what} never appeared`);
  }
  return locator.first();
}

const button = (page, name) => page.getByRole('button', { name });

async function tap(j, action) {
  j.taps += 1;
  await action();
}

const STEPS = {
  async stores(page, j) {
    await page.goto(j.ctx.baseUrl, { waitUntil: 'load' });
    await view(page, 'stores');
    await need(page.getByRole('button', { name: RACK_JOURNEY.store, exact: true }), `a ${RACK_JOURNEY.store} button`);
    j.axe.push(await runAxe(page, 'rack stores'));
    return measure(page, j, 'stores');
  },
  async rack(page, j) {
    await tap(j, () => page.getByRole('button', { name: RACK_JOURNEY.store, exact: true }).click());
    await view(page, 'store');
    for (const name of RACK_JOURNEY.pieces) {
      const add = await need(button(page, new RegExp(`^Add ${escape(name)}, .+ to the rack$`)), `"Add ${name}, <colour> to the rack"`);
      await tap(j, () => add.click());
      await need(button(page, new RegExp(`^Take ${escape(name)}, .+ off the rack$`)), `"Take ${name}, <colour> off the rack" after adding it`);
    }
    await need(button(page, new RegExp(`^Try on ${RACK_JOURNEY.pieces.length}\\b`)), `"Try on ${RACK_JOURNEY.pieces.length}"`);
    return measure(page, j, 'store');
  },
  async you(page, j) {
    const onward = await need(button(page, new RegExp(`^Try on ${RACK_JOURNEY.pieces.length}\\b`)), `"Try on ${RACK_JOURNEY.pieces.length}"`);
    await tap(j, () => onward.click());
    await view(page, 'you');
    j.axe.push(await runAxe(page, 'rack you'));
    return measure(page, j, 'you');
  },
  async 'try-on'(page, j) {
    const file = await need(page.locator(`${APP} input[type=file]`), 'a photo input', undefined);
    await tap(j, () => file.setInputFiles(j.ctx.photoPath));
    await need(page.locator(`${APP} [data-photo="ready"]`), 'the photo', 30_000);
    const metric = page.getByRole('radio', { name: 'cm · kg', exact: true });
    if ((await metric.getAttribute('aria-checked')) !== 'true') await tap(j, () => metric.click());
    await tap(j, () => page.getByRole('textbox', { name: /^Height/ }).fill(RACK_JOURNEY.body.heightCm));
    await tap(j, () => page.getByRole('textbox', { name: /^Weight/ }).fill(RACK_JOURNEY.body.weightKg));
    const start = page.getByRole('button', { name: new RegExp(`^Try on ${RACK_JOURNEY.pieces.length}\\b`) }).first();
    await page.waitForFunction((el) => !el.disabled, await start.elementHandle());
    await page.evaluate(() => {
      const arrivals = [];
      const seen = new Set();
      const record = (card) => {
        const key = card.getAttribute('data-card');
        if (seen.has(key)) return;
        seen.add(key);
        arrivals.push({ key, name: card.getAttribute('data-name'), t: performance.now() });
      };
      const scan = () => {
        for (const card of document.querySelectorAll('[data-card][data-state="done"]')) {
          const img = card.querySelector('img');
          if (img?.complete && img.naturalWidth > 0) record(card);
          else img?.addEventListener('load', () => record(card), { once: true });
        }
      };
      new MutationObserver(scan).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state', 'src'] });
      window.__rack = { arrivals, t0: performance.now() };
    });
    await tap(j, () => start.click());
    j.rack.tapsToFirstPhoto = j.taps;
    await view(page, 'wall');
    await page.waitForFunction(() => window.__rack.arrivals.length >= 1, null, { timeout: j.ctx.tryOnTimeoutMs, polling: 'raf' });
    const first = await page.evaluate(() => (window.__rack.arrivals[0].t - window.__rack.t0) / 1000);
    j.rack.secondsToFirstResult = Math.round(first * 10) / 10;
    const problems = firstPhotoProblems({ taps: j.rack.tapsToFirstPhoto, seconds: j.rack.secondsToFirstResult, mocked: j.mocked });
    if ((await page.locator(APP).getAttribute('data-run')) === 'running') await measure(page, j, 'wall-running');
    if (problems.length) throw new Error(problems.join('; '));
    return { taps: j.rack.tapsToFirstPhoto, firstResultS: j.rack.secondsToFirstResult };
  },
  async arrivals(page, j) {
    const n = RACK_JOURNEY.pieces.length;
    await page.waitForFunction((want) => window.__rack.arrivals.length >= want && document.querySelector('.rk-app')?.dataset.run === 'done', n, { timeout: j.ctx.tryOnTimeoutMs });
    const arrivals = await page.evaluate(() => window.__rack.arrivals.map((a) => ({ name: a.name, s: Math.round((a.t - window.__rack.t0) / 100) / 10 })));
    j.rack.arrivals = arrivals;
    j.rack.maxPassesAtOnce = j.mocks.space?.stats.maxAtOnce ?? null;
    const problems = arrivalProblems({ arrivals, pieces: RACK_JOURNEY.pieces, passMs: j.ctx.passMs, mocked: j.mocked, maxAtOnce: j.rack.maxPassesAtOnce });
    j.axe.push(await runAxe(page, 'rack results'));
    await measure(page, j, 'wall-done');
    if (problems.length) throw new Error(problems.join('; '));
    return { arrivals };
  },
  async piece(page, j) {
    await (await need(page.getByRole('button', { name: `Open ${RACK_JOURNEY.pieces[0]}`, exact: true }), `"Open ${RACK_JOURNEY.pieces[0]}"`)).click();
    await view(page, 'piece');
    await need(page.getByRole('radio', { name: /, your size$/ }), 'a size button "<size>, your size"');
    j.axe.push(await runAxe(page, 'rack piece'));
    return measure(page, j, 'piece');
  },
  async keep(page, j) {
    await (await need(page.getByRole('button', { name: 'Keep', exact: true }), '"Keep"')).click();
    await need(page.getByRole('button', { name: 'Kept', exact: true }), '"Kept" after tapping Keep');
    if (j.kind === 'desktop') {
      await (await need(page.getByRole('button', { name: 'Close', exact: true }), '"Close" on the open piece')).click();
      await view(page, 'wall');
      await need(page.locator(`${APP} aside [data-kept]`), 'the kept list beside the wall');
    } else {
      await (await need(page.locator(`${APP} [data-back]`), 'the way back to the wall')).click();
      await view(page, 'wall');
      await (await need(button(page, /^Kept · 1$/), '"Kept · 1"')).click();
      await view(page, 'kept');
    }
    const kept = await page.locator(`${APP} [data-kept]`).count();
    if (kept !== 1) throw new Error(`the kept list shows ${kept} pieces, expected 1`);
    j.axe.push(await runAxe(page, 'rack kept'));
    return measure(page, j, 'kept');
  },
};

export async function runRack(ctx) {
  const { browser, device, baseUrl, outDir } = ctx;
  const record = { id: device.id, label: device.label, browser: device.browser, journey: 'rack', space: device.space, ok: false, steps: [], screenshots: [], axe: [] };
  const rack = { required: RACK_REQUIRED, tapsToFirstPhoto: null, secondsToFirstResult: null, maxPassesAtOnce: null, arrivals: [], words: {}, waysForward: {} };
  record.rack = rack;
  const context = await browser.newContext({ ...device.options, acceptDownloads: true, locale: 'en-US', timezoneId: 'America/Los_Angeles' });
  context.setDefaultTimeout(15_000);
  const mocks = await ctx.prepare(context);
  const page = await context.newPage();
  const seen = watch(page, new URL(baseUrl).origin);
  const shot = shooter(page, outDir, device.id, record);
  const j = { ctx, kind: device.kind, mocks, mocked: device.space === 'mock', taps: 0, rack, axe: record.axe };
  let reached = true;
  try {
    for (const step of RACK_STEPS) {
      const required = RACK_REQUIRED.includes(step.id);
      if (!reached) {
        record.steps.push({ name: step.name, id: step.id, status: required ? 'fail' : 'pending', ok: !required, error: 'not reached' });
        continue;
      }
      const started = Date.now();
      page.setDefaultTimeout(required ? 15_000 : 5_000);
      try {
        const detail = await STEPS[step.id](page, j);
        record.steps.push({ name: step.name, id: step.id, status: 'pass', ok: true, ms: Date.now() - started, ...(detail ? { detail } : {}) });
        await shot(step.screens.at(-1).replace('-', ' '), { here: true });
        if (step.id === 'piece') await shot('piece sizes', { at: '.rk-chips' });
      } catch (err) {
        const error = err.message.split('\n')[0];
        record.steps.push({ name: step.name, id: step.id, status: required ? 'fail' : 'pending', ok: !required, ms: Date.now() - started, error });
        await shot(`${required ? 'failed' : 'pending'} ${step.id}`, { here: true });
        reached = false;
      }
    }
  } finally {
    await page.waitForTimeout(250);
    Object.assign(record, seen, { spaceMock: mocks.space, network: mocks.network });
    rack.pending = record.steps.filter((s) => s.status === 'pending').map((s) => s.id);
    await context.close();
  }
  record.ok = record.steps.every((s) => s.ok);
  return record;
}
