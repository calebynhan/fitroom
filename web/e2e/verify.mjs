#!/usr/bin/env node
// End-to-end check of the try-on path, in real browsers at three sizes: 1440 px desktop (Chromium), iPhone 13 (WebKit,
// as Playwright's iPhone profile is) and Pixel 7 (Chromium), with each fixture (e2e/lib/fixtures.mjs: the seated photo,
// then the standing one). Starts vite dev, adds the fixture's photo, enters 178 cm / 72 kg, wears the black Crew Neck
// T-Shirt + beige Ultra Stretch Pants, tries them on (on the standing photo, checks the caption says the hem lock set
// the size), downloads the photo; runs axe on the start page and the result, and collects console errors. Evidence
// (screenshots, the downloads, report.json; the standing runs as <device>-standing-...) goes to evidence/<timestamp>/.
// Exit code 0 = everything passed, 1 = a check failed, 2 = it couldn't run.
//
//   npm run verify                       the Space is mocked (e2e/lib/space-mock.mjs) with the fixture's try-on,
//                                        and the run is offline: product photos and fonts from e2e/fixtures/network/,
//                                        anything else outside localhost refused (e2e/lib/network-fixtures.mjs)
//   npm run verify -- --record-network   the same, saving what the run asks for as the fixtures: fonts fetched from
//                                        Google, product photos drawn from catalog.json (e2e/lib/stand-ins.mjs), never
//                                        fetched (after a change that shows new items or fonts: "no fixture for ...")
//   npm run verify:live                  the first device with the first fixture uses the real FASHN Space (2 passes of
//                                        today's free GPU allowance for this network: about 3 a day), the rest the mock
//   VITE_TRYON_URL=<server> node e2e/verify.mjs --server --devices desktop --fixtures standing
//                                        the app's own passes on our try-on server (tryon-server/), no Space and no
//                                        allowance; fonts and product photos still from the fixtures, the server's
//                                        address kept out of the evidence (behind HTTPS_PROXY the browser uses it)
//   node e2e/verify.mjs --devices pixel7 --fixtures standing --url https://fitroom-woad.vercel.app --pass-ms 3000 --headed
import { mkdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium, devices, webkit } from '@playwright/test';
import { runDevice, writeReport } from './lib/flow.mjs';
import { startImaging } from './lib/imaging.mjs';
import { startVite } from './lib/vite.mjs';
import { mockSpace } from './lib/space-mock.mjs';
import { FIXTURE_IDS, FIXTURES as TRY_ONS } from './lib/fixtures.mjs';
import { openNetworkFixtures } from './lib/network-fixtures.mjs';
import { standInSpec } from './lib/stand-ins.mjs';

const WEB_DIR = fileURLToPath(new URL('..', import.meta.url));
const FIXTURES = join(WEB_DIR, 'e2e', 'fixtures');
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
      server: { type: 'boolean', default: false },
      devices: { type: 'string', default: Object.keys(DEVICES).join(',') },
      url: { type: 'string' },
      'pass-ms': { type: 'string', default: '1500' },
      headed: { type: 'boolean', default: false },
      'record-network': { type: 'boolean', default: false },
      fixtures: { type: 'string', default: FIXTURE_IDS.join(',') },
    },
  });
  const list = (text) => text.split(',').map((s) => s.trim()).filter(Boolean);
  const ids = list(values.devices);
  const unknown = ids.filter((id) => !DEVICES[id]);
  if (ids.length === 0 || unknown.length) throw new Error(`--devices: use any of ${Object.keys(DEVICES).join(', ')}`);
  const fixtures = list(values.fixtures);
  if (fixtures.length === 0 || fixtures.some((f) => !TRY_ONS[f])) throw new Error(`--fixtures: use any of ${FIXTURE_IDS.join(', ')}`);
  if (new Set(fixtures).size !== fixtures.length) throw new Error('--fixtures: name each fixture once (their evidence files would collide)');
  // the live run sends the seated photo to the real Space, as it always has; never the others
  if (values.live && !fixtures.includes('seated')) throw new Error('--live: the live run uses the seated fixture, so --fixtures must include seated');
  // our own try-on server: its address comes from the environment and is never written to the evidence
  const server = values.server ? serverOrigin() : null;
  if (values.server && values.live) throw new Error('--server and --live: one or the other');
  if (values.server && values.url) throw new Error('--server builds the app with VITE_TRYON_URL, so it cannot check --url');
  if (values.server && values['record-network']) throw new Error('--server: record the network fixtures in mock mode');
  const passMs = Number(values['pass-ms']);
  if (!Number.isFinite(passMs) || passMs < 0 || passMs > 60_000) throw new Error('--pass-ms: 0 to 60000');
  return { live: values.live, server, ids, fixtures, url: values.url ?? null, passMs, headed: values.headed, recordNetwork: values['record-network'] };
}

/** The origin of the try-on server named by VITE_TRYON_URL (vite builds the app with the same variable). */
function serverOrigin() {
  const raw = process.env.VITE_TRYON_URL;
  if (!raw) throw new Error('--server: set VITE_TRYON_URL to the try-on server (tryon-server/README.md) in the environment');
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('--server: VITE_TRYON_URL is not a URL');
  }
  return url.origin;
}

/** The report without the try-on server's address: anyone who has it can use the GPU. */
function withoutServer(report, server) {
  if (!server) return report;
  const host = new URL(server).host;
  return JSON.parse(JSON.stringify(report).split(server).join('<try-on server>').split(host).join('<try-on server>'));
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
    const who = { id: device.id, label: device.label, browser: device.browser, fixture: ctx.fixture.id, space: device.space };
    return { ...who, ok: false, ...empty, steps: [{ name: 'run the device', ok: false, error: String(err?.message ?? err) }] };
  }
}

/** One device with one fixture: a fresh context, the mocks (unless live), the path, and what failed. */
async function runOne({ id, fixture, imaging, live, options, app, network, browsers }) {
  const seated = fixture.id === 'seated';
  // the seated runs keep their names (desktop-01-start.png); the others carry the fixture's (desktop-standing-01-...)
  const space = options.server ? 'server' : live ? 'live' : 'mock';
  const device = { ...DEVICES[id], id: seated ? id : `${id}-${fixture.id}`, label: seated ? DEVICES[id].label : `${DEVICES[id].label}, ${fixture.id}`, space };
  const origin = new URL(app.url).origin;
  // behind a proxy (a cloud session) the browser needs it to reach the server; the app itself stays direct
  const proxy = options.server && process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } } : {};
  browsers[device.browser] ??= await ENGINES[device.browser].launch({ headless: !options.headed, ...proxy });
  console.log(`→ ${device.label} (${device.browser}, ${options.server ? 'our try-on server, otherwise offline' : live ? 'live Space, network' : `mock Space, offline${options.recordNetwork ? ', recording' : ''}`})`);
  const record = await runDeviceSafely(device, {
    browser: browsers[device.browser],
    fixture,
    baseUrl: app.url,
    outDir: options.outDir,
    imaging,
    photoPath: join(FIXTURES, fixture.person),
    photoSize: imaging.size,
    tryOnTimeoutMs: live || options.server ? LIVE_TRYON_MS : MOCK_TRYON_MS,
    prepare: async (context) => {
      if (live) return { space: null, network: null };
      // the real model on our own server; everything else as offline as the mock run (fonts and drawn product photos)
      if (options.server) return { space: null, network: await network.install(context, { origin, allow: [options.server] }) };
      // the network first: routes registered later (the Space's) take precedence over it
      const offline = await network.install(context, { origin });
      const space = await mockSpace(context, { imaging, origin, passMs: options.passMs, configPath: SPACE_CONFIG, infoPath: SPACE_INFO, uploadInPage: device.browser === 'webkit' });
      return { space, network: offline };
    },
  });
  record.failures = failuresOf(record);
  record.ok = record.failures.length === 0;
  for (const s of record.steps) console.log(`  ${s.ok ? '✓' : '✗'} ${s.name}${s.ms !== undefined ? ` (${(s.ms / 1000).toFixed(1)} s)` : ''}`);
  for (const f of record.failures) console.log(`  ! ${f}`);
  return record;
}

/** Recording: a run of every device and fixture that passed is the whole set; files no run asked for are dropped. */
async function saveRecording(network, report, options) {
  const complete = report.ok && !options.live && options.ids.length === Object.keys(DEVICES).length && options.fixtures.length === FIXTURE_IDS.length;
  const saved = await network.save({ complete });
  console.log(`network fixtures: ${saved.entries} in ${saved.index}${saved.removed.length ? `, ${saved.removed.length} unused removed` : ''}`);
  return saved;
}

async function main() {
  const options = readOptions();
  options.outDir = join(WEB_DIR, 'evidence', stamp());
  await mkdir(options.outDir, { recursive: true });
  const report = {
    startedAt: new Date().toISOString(),
    mode: options.server ? 'server' : options.live ? 'live' : 'mock',
    network: options.recordNetwork ? 'recording' : 'fixtures',
    fixtures: options.fixtures,
    baseUrl: null,
    ok: false,
    devices: [],
    failures: [],
  };
  const app = options.url ? { url: options.url, close: async () => undefined } : await startVite(WEB_DIR);
  report.baseUrl = app.url;
  // one image helper per fixture: the mocked Space answers each pass from that fixture's try-on
  const imagings = {};
  const browsers = {};
  try {
    for (const f of options.fixtures) imagings[f] = await startImaging({ personPath: join(FIXTURES, TRY_ONS[f].person), resultPath: join(FIXTURES, TRY_ONS[f].result) });
    const draw = options.recordNetwork ? await standIns(imagings[options.fixtures[0]]) : null;
    const network = await openNetworkFixtures(NETWORK_FIXTURES, { record: options.recordNetwork, draw });
    for (const f of options.fixtures) {
      for (const [i, id] of options.ids.entries()) {
        const live = options.live && f === 'seated' && i === 0;
        report.devices.push(await runOne({ id, fixture: TRY_ONS[f], imaging: imagings[f], live, options, app, network, browsers }));
      }
    }
    report.failures = report.devices.flatMap((d) => d.failures.map((f) => `${d.id}: ${f}`));
    report.ok = report.devices.length > 0 && report.failures.length === 0;
    report.finishedAt = new Date().toISOString();
    if (options.recordNetwork) report.networkFixtures = await saveRecording(network, report, options);
  } finally {
    await Promise.all(Object.values(browsers).map((b) => b.close()));
    await Promise.all(Object.values(imagings).map((im) => im.close()));
    await app.close();
  }
  const file = await writeReport(options.outDir, withoutServer(report, options.server));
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
