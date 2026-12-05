#!/usr/bin/env node
// End-to-end check of the try-on path, in real browsers at three sizes: 1440 px desktop (Chromium), iPhone 13 (WebKit,
// as Playwright's iPhone profile is) and Pixel 7 (Chromium). Starts vite dev, adds e2e/fixtures/person.png, enters
// 178 cm / 72 kg, wears the black Crew Neck T-Shirt + beige Ultra Stretch Pants, tries them on, downloads the photo;
// runs axe on the start page and the result, and collects console errors. Evidence (screenshots, the downloads,
// report.json) goes to evidence/<timestamp>/. Exit code 0 = everything passed, 1 = a check failed, 2 = it couldn't run.
//
//   npm run verify                       the Space is mocked (e2e/lib/space-mock.mjs) with e2e/fixtures/space-result.jpg,
//                                        and the run is offline: product photos and fonts from e2e/fixtures/network/,
//                                        anything else outside localhost refused (e2e/lib/network-fixtures.mjs)
//   npm run verify -- --record-network   the same, saving what the run asks for as the fixtures: fonts fetched from
//                                        Google, product photos drawn from catalog.json (e2e/lib/stand-ins.mjs), never
//                                        fetched (after a change that shows new items or fonts: "no fixture for ...")
//   npm run verify:live                  the first device uses the real FASHN Space (2 passes of today's free GPU
//                                        allowance for this network: about 3 a day), the others the mock
//   node e2e/verify.mjs --devices pixel7 --url https://fitroom-woad.vercel.app --pass-ms 3000 --headed
import { mkdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium, devices, webkit } from '@playwright/test';
import { runDevice, writeReport } from './lib/flow.mjs';
import { startImaging } from './lib/imaging.mjs';
import { startVite } from './lib/vite.mjs';
import { mockSpace } from './lib/space-mock.mjs';
import { openNetworkFixtures } from './lib/network-fixtures.mjs';
import { standInSpec } from './lib/stand-ins.mjs';

const WEB_DIR = fileURLToPath(new URL('..', import.meta.url));
const FIXTURES = join(WEB_DIR, 'e2e', 'fixtures');
const PERSON = join(FIXTURES, 'person.png');
const RESULT = join(FIXTURES, 'space-result.jpg');
const SPACE_CONFIG = join(FIXTURES, 'space-config.json');
const SPACE_INFO = join(FIXTURES, 'space-info.json');
const NETWORK_FIXTURES = join(FIXTURES, 'network');
const CATALOG = join(WEB_DIR, 'public', 'catalog.json');
/** The app gives a pass up to 10 min (tryon/space.ts); two passes plus a queue on the real Space. */
const LIVE_TRYON_MS = 22 * 60_000;
const MOCK_TRYON_MS = 120_000;

/** Recording: draws the stand-in for a UNIQLO photo URL (e2e/lib/stand-ins.mjs) with the helper browser. */
async function standIns(imaging) {
  const catalog = JSON.parse(await readFile(CATALOG, 'utf8'));
  return async (upstream) => {
    const spec = standInSpec(upstream, catalog);
    if (!spec) throw new Error(`no stand-in for ${upstream}: not a product photo or swatch URL (e2e/lib/stand-ins.mjs)`);
    return { status: 200, headers: { 'content-type': 'image/jpeg' }, body: await imaging.drawStandIn(spec) };
  };
}

const withoutBrowserType = ({ defaultBrowserType: _ignored, ...options }) => options;
const DEVICES = {
  // fixedLayout: wider than 900 px the app is one screen tall and its two panes scroll (styles.css); the page must not
  desktop: { label: '1440 px desktop', browser: 'chromium', fixedLayout: true, options: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 } },
  iphone13: { label: 'iPhone 13', browser: devices['iPhone 13'].defaultBrowserType, options: withoutBrowserType(devices['iPhone 13']) },
  pixel7: { label: 'Pixel 7', browser: devices['Pixel 7'].defaultBrowserType, options: withoutBrowserType(devices['Pixel 7']) },
};
const ENGINES = { chromium, webkit };

function readOptions() {
  const { values } = parseArgs({
    options: {
      live: { type: 'boolean', default: false },
      devices: { type: 'string', default: Object.keys(DEVICES).join(',') },
      url: { type: 'string' },
      'pass-ms': { type: 'string', default: '1500' },
      headed: { type: 'boolean', default: false },
      'record-network': { type: 'boolean', default: false },
    },
  });
  const ids = values.devices.split(',').map((s) => s.trim()).filter(Boolean);
  const unknown = ids.filter((id) => !DEVICES[id]);
  if (ids.length === 0 || unknown.length) throw new Error(`--devices: use any of ${Object.keys(DEVICES).join(', ')}`);
  const passMs = Number(values['pass-ms']);
  if (!Number.isFinite(passMs) || passMs < 0 || passMs > 60_000) throw new Error('--pass-ms: 0 to 60000');
  return { live: values.live, ids, url: values.url ?? null, passMs, headed: values.headed, recordNetwork: values['record-network'] };
}

const stamp = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '-');

/** What makes a device fail besides its steps: errors in the page, axe violations, broken requests, mock problems. */
function failuresOf(record) {
  const out = record.steps.filter((s) => !s.ok).map((s) => `${s.name}: ${s.error}`);
  if (!record.ok && out.length === 0) out.push('the run stopped before the last step');
  out.push(...record.consoleErrors.filter((e) => !e.ignored).map((e) => `console error: ${e.text}`));
  out.push(...record.pageErrors.map((e) => `uncaught: ${e.split('\n')[0]}`));
  out.push(...record.failedRequests.filter((r) => r.sameOrigin).map((r) => `request ${r.method} ${r.url}: ${r.failure}`));
  out.push(...record.dialogs.map((d) => `unexpected ${d.type} dialog: ${d.message}`));
  for (const run of record.axe) out.push(...run.violations.map((v) => `axe (${run.label}) ${v.impact} ${v.id}: ${v.help} [${v.nodeCount} node(s)]`));
  out.push(...(record.spaceMock?.problems ?? []));
  out.push(...(record.network?.problems ?? []));
  return out;
}

/** runDevice, but a crash (browser, context) is this device's failure rather than the end of the run. */
async function runDeviceSafely(device, ctx) {
  try {
    return await runDevice({ ...ctx, device });
  } catch (err) {
    const empty = { consoleErrors: [], pageErrors: [], failedRequests: [], dialogs: [], axe: [], screenshots: [] };
    return { id: device.id, label: device.label, browser: device.browser, space: device.space, ok: false, ...empty, steps: [{ name: 'run the device', ok: false, error: String(err?.message ?? err) }] };
  }
}

async function main() {
  const options = readOptions();
  const outDir = join(WEB_DIR, 'evidence', stamp());
  await mkdir(outDir, { recursive: true });
  const report = {
    startedAt: new Date().toISOString(),
    mode: options.live ? 'live' : 'mock',
    network: options.recordNetwork ? 'recording' : 'fixtures',
    baseUrl: null,
    ok: false,
    devices: [],
    failures: [],
  };
  const app = options.url ? { url: options.url, close: async () => undefined } : await startVite(WEB_DIR);
  report.baseUrl = app.url;
  const imaging = await startImaging({ personPath: PERSON, resultPath: RESULT });
  const network = await openNetworkFixtures(NETWORK_FIXTURES, { record: options.recordNetwork, draw: options.recordNetwork ? await standIns(imaging) : null });
  const origin = new URL(app.url).origin;
  const browsers = {};
  try {
    for (const [i, id] of options.ids.entries()) {
      const device = { id, ...DEVICES[id], space: options.live && i === 0 ? 'live' : 'mock' };
      browsers[device.browser] ??= await ENGINES[device.browser].launch({ headless: !options.headed });
      console.log(`→ ${device.label} (${device.browser}, ${device.space === 'live' ? 'live Space, network' : `mock Space, offline${options.recordNetwork ? ', recording' : ''}`})`);
      const record = await runDeviceSafely(device, {
        browser: browsers[device.browser],
        baseUrl: app.url,
        outDir,
        imaging,
        photoPath: PERSON,
        photoSize: imaging.size,
        tryOnTimeoutMs: device.space === 'live' ? LIVE_TRYON_MS : MOCK_TRYON_MS,
        prepare: async (context) => {
          if (device.space === 'live') return { space: null, network: null };
          // the network first: routes registered later (the Space's) take precedence over it
          const offline = await network.install(context, { origin });
          const space = await mockSpace(context, { imaging, origin, passMs: options.passMs, configPath: SPACE_CONFIG, infoPath: SPACE_INFO, uploadInPage: device.browser === 'webkit' });
          return { space, network: offline };
        },
      });
      record.failures = failuresOf(record);
      record.ok = record.failures.length === 0;
      report.devices.push(record);
      for (const s of record.steps) console.log(`  ${s.ok ? '✓' : '✗'} ${s.name}${s.ms !== undefined ? ` (${(s.ms / 1000).toFixed(1)} s)` : ''}`);
      for (const f of record.failures) console.log(`  ! ${f}`);
    }
  } finally {
    await Promise.all(Object.values(browsers).map((b) => b.close()));
    await imaging.close();
    await app.close();
  }
  report.failures = report.devices.flatMap((d) => d.failures.map((f) => `${d.id}: ${f}`));
  report.ok = report.devices.length > 0 && report.failures.length === 0;
  report.finishedAt = new Date().toISOString();
  if (options.recordNetwork) {
    // a recording of every device that passed is the whole set: files no run asked for are dropped
    report.networkFixtures = await network.save({ complete: report.ok && !options.live && options.ids.length === Object.keys(DEVICES).length });
    console.log(`network fixtures: ${report.networkFixtures.entries} in ${report.networkFixtures.index}${report.networkFixtures.removed.length ? `, ${report.networkFixtures.removed.length} unused removed` : ''}`);
  }
  const file = await writeReport(outDir, report);
  console.log(`\n${report.ok ? 'PASS' : 'FAIL'}: ${report.devices.filter((d) => d.ok).length}/${report.devices.length} devices · ${relative(process.cwd(), file)}`);
  return report.ok ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`verify could not run: ${err?.stack ?? err}`);
    process.exit(2);
  },
);
