#!/usr/bin/env node
import { mkdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium, devices, webkit } from '@playwright/test';
import { runDevice, writeReport } from './lib/flow.mjs';
import { runRack } from './lib/rack.mjs';
import { RACK_REQUIRED, RACK_STEPS } from './lib/rack-journey.mjs';
import { startImaging } from './lib/imaging.mjs';
import { startVite } from './lib/vite.mjs';
import { hostPattern, mockSpace } from './lib/space-mock.mjs';
import { FIXTURE_IDS, FIXTURES as TRY_ONS } from './lib/fixtures.mjs';
import { openNetworkFixtures } from './lib/network-fixtures.mjs';
import { standInSpec } from './lib/stand-ins.mjs';

const WEB_DIR = fileURLToPath(new URL('..', import.meta.url));
const FIXTURES = join(WEB_DIR, 'e2e', 'fixtures');
const SPACE_CONFIG = join(FIXTURES, 'space-config.json');
const SPACE_INFO = join(FIXTURES, 'space-info.json');
const NETWORK_FIXTURES = join(FIXTURES, 'network');
const CATALOG = join(WEB_DIR, 'public', 'catalog.json');
const LIVE_TRYON_MS = 22 * 60_000;
const MOCK_TRYON_MS = 120_000;
const MOCK_SERVER = 'https://tryon.fitroom.test/';
const RACK_PORT = 5181;
const JOURNEYS = ['shopper', 'rack'];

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
  desktop: { label: '1440 px desktop', kind: 'desktop', browser: 'chromium', fixedLayout: true, options: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 } },
  iphone13: { label: 'iPhone 13', kind: 'phone', browser: devices['iPhone 13'].defaultBrowserType, options: withoutBrowserType(devices['iPhone 13']) },
  pixel7: { label: 'Pixel 7', kind: 'phone', browser: devices['Pixel 7'].defaultBrowserType, options: withoutBrowserType(devices['Pixel 7']) },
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
      journeys: { type: 'string', default: JOURNEYS.join(',') },
    },
  });
  const list = (text) => text.split(',').map((s) => s.trim()).filter(Boolean);
  const ids = list(values.devices);
  const unknown = ids.filter((id) => !DEVICES[id]);
  if (ids.length === 0 || unknown.length) throw new Error(`--devices: use any of ${Object.keys(DEVICES).join(', ')}`);
  const fixtures = list(values.fixtures);
  if (fixtures.length === 0 || fixtures.some((f) => !TRY_ONS[f])) throw new Error(`--fixtures: use any of ${FIXTURE_IDS.join(', ')}`);
  if (new Set(fixtures).size !== fixtures.length) throw new Error('--fixtures: name each fixture once (their evidence files would collide)');
  if (values.live && !fixtures.includes('seated')) throw new Error('--live: the live run uses the seated fixture, so --fixtures must include seated');
  const server = values.server ? serverOrigin() : null;
  if (values.server && values.live) throw new Error('--server and --live: one or the other');
  if (values.server && values.url) throw new Error('--server builds the app with VITE_TRYON_URL, so it cannot check --url');
  if (values.server && values['record-network']) throw new Error('--server: record the network fixtures in mock mode');
  const journeys = list(values.journeys);
  if (journeys.length === 0 || journeys.some((x) => !JOURNEYS.includes(x))) throw new Error(`--journeys: use any of ${JOURNEYS.join(', ')}`);
  if (values.url && journeys.includes('rack')) throw new Error('--url: the rack needs a build with VITE_RACK=1 and a try-on server, so add --journeys shopper');
  const passMs = Number(values['pass-ms']);
  if (!Number.isFinite(passMs) || passMs < 0 || passMs > 60_000) throw new Error('--pass-ms: 0 to 60000');
  return { live: values.live, server, ids, fixtures, journeys, url: values.url ?? null, passMs, headed: values.headed, recordNetwork: values['record-network'] };
}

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

function withoutServer(report, server) {
  if (!server) return report;
  const host = new URL(server).host;
  return JSON.parse(JSON.stringify(report).split(server).join('<try-on server>').split(host).join('<try-on server>'));
}

const stamp = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '-');

function failuresOf(record) {
  const out = record.steps.filter((s) => !s.ok).map((s) => `${s.name}: ${s.error}`);
  if (!record.ok && out.length === 0) out.push('the run stopped before the last step');
  out.push(...record.consoleErrors.filter((e) => !e.ignored).map((e) => `console error: ${e.text}`));
  out.push(...record.pageErrors.map((e) => `uncaught: ${e.split('\n')[0]}`));
  out.push(...record.failedRequests.filter((r) => r.sameOrigin && !r.expected).map((r) => `request ${r.method} ${r.url}: ${r.failure}`));
  out.push(...record.dialogs.map((d) => `unexpected ${d.type} dialog: ${d.message}`));
  for (const run of record.axe) out.push(...run.violations.map((v) => `axe (${run.label}) ${v.impact} ${v.id}: ${v.help} [${v.nodeCount} node(s)]`));
  out.push(...(record.spaceMock?.problems ?? []));
  out.push(...(record.network?.problems ?? []));
  return out;
}

async function runDeviceSafely(device, ctx) {
  try {
    return await runDevice({ ...ctx, device });
  } catch (err) {
    const empty = { consoleErrors: [], pageErrors: [], failedRequests: [], dialogs: [], axe: [], screenshots: [] };
    const who = { id: device.id, label: device.label, browser: device.browser, fixture: ctx.fixture.id, space: device.space };
    return { ...who, ok: false, ...empty, steps: [{ name: 'run the device', ok: false, error: String(err?.message ?? err) }] };
  }
}

async function runOne({ id, fixture, imaging, live, options, app, network, browsers }) {
  const seated = fixture.id === 'seated';
  const space = options.server ? 'server' : live ? 'live' : 'mock';
  const device = { ...DEVICES[id], id: seated ? id : `${id}-${fixture.id}`, label: seated ? DEVICES[id].label : `${DEVICES[id].label}, ${fixture.id}`, space };
  const origin = new URL(app.url).origin;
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
      if (options.server) return { space: null, network: await network.install(context, { origin, allow: [options.server] }) };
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

const RACK_FIXTURE = 'standing';
const STATUS_MARK = { pass: '✓', fail: '✗', pending: '…' };

async function runRackOne({ id, imaging, options, app, network, browsers }) {
  const space = options.server ? 'server' : 'mock';
  const device = { ...DEVICES[id], id: `${id}-rack`, label: `${DEVICES[id].label}, rack`, space };
  const origin = new URL(app.url).origin;
  const proxy = options.server && process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } } : {};
  browsers[device.browser] ??= await ENGINES[device.browser].launch({ headless: !options.headed, ...proxy });
  console.log(`→ ${device.label} (${device.browser}, ${options.server ? 'our try-on server, otherwise offline' : 'mock try-on server, offline'})`);
  let record;
  try {
    record = await runRack({
      browser: browsers[device.browser],
      device,
      baseUrl: app.url,
      outDir: options.outDir,
      photoPath: join(FIXTURES, TRY_ONS[RACK_FIXTURE].person),
      passMs: options.passMs,
      tryOnTimeoutMs: options.server ? LIVE_TRYON_MS : MOCK_TRYON_MS,
      prepare: async (context) => {
        if (options.server) return { space: null, network: await network.install(context, { origin, allow: [options.server] }) };
        const offline = await network.install(context, { origin });
        const space = await mockSpace(context, {
          imaging,
          origin,
          passMs: options.passMs,
          configPath: SPACE_CONFIG,
          infoPath: SPACE_INFO,
          uploadInPage: device.browser === 'webkit',
          host: hostPattern(MOCK_SERVER),
          bottomsUnchanged: true,
        });
        return { space, network: offline };
      },
    });
  } catch (err) {
    const empty = { consoleErrors: [], pageErrors: [], failedRequests: [], dialogs: [], axe: [], screenshots: [] };
    record = { id: device.id, label: device.label, browser: device.browser, journey: 'rack', space, ok: false, ...empty, steps: [{ name: 'run the rack journey', ok: false, error: String(err?.message ?? err) }] };
  }
  record.failures = failuresOf(record);
  record.ok = record.failures.length === 0;
  for (const s of record.steps) console.log(`  ${STATUS_MARK[s.status] ?? (s.ok ? '✓' : '✗')} ${s.name}${s.status === 'pending' ? ` (pending: ${s.error})` : ''}${s.ms !== undefined && s.status !== 'pending' ? ` (${(s.ms / 1000).toFixed(1)} s)` : ''}`);
  const r = record.rack;
  if (r) console.log(`  taps to the first photo ${r.tapsToFirstPhoto ?? '—'} · first result ${r.secondsToFirstResult ?? '—'} s · words ${Object.entries(r.words).map(([k, v]) => `${k} ${v.count}/${v.budget}`).join(', ') || '—'}`);
  for (const f of record.failures) console.log(`  ! ${f}`);
  return record;
}

function rackSummary(devices) {
  const racks = devices.filter((d) => d.journey === 'rack');
  if (racks.length === 0) return null;
  const pending = [...new Set(racks.flatMap((d) => d.rack?.pending ?? []))];
  const steps = RACK_STEPS.length;
  return {
    required: RACK_REQUIRED,
    pending,
    devices: racks.map((d) => ({ id: d.id, ok: d.ok, tapsToFirstPhoto: d.rack?.tapsToFirstPhoto ?? null, secondsToFirstResult: d.rack?.secondsToFirstResult ?? null, maxPassesAtOnce: d.rack?.maxPassesAtOnce ?? null, words: d.rack?.words ?? {} })),
    line: `rack ${racks.filter((d) => d.ok).length}/${racks.length} devices · ${RACK_REQUIRED.length} of ${steps} steps required${pending.length ? ` · pending: ${pending.join(', ')}` : ''}`,
  };
}

async function saveRecording(network, report, options) {
  const complete = report.ok && !options.live && options.ids.length === Object.keys(DEVICES).length && options.fixtures.length === FIXTURE_IDS.length && options.journeys.length === JOURNEYS.length;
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
  const rackApp = options.journeys.includes('rack')
    ? await startVite(WEB_DIR, { port: RACK_PORT, cacheDir: join(WEB_DIR, 'node_modules', '.vite-rack'), env: { VITE_RACK: '1', VITE_TRYON_URL: options.server ? process.env.VITE_TRYON_URL : MOCK_SERVER } })
    : null;
  report.rackUrl = rackApp?.url ?? null;
  const imagings = {};
  const browsers = {};
  try {
    const imagingFixtures = [...new Set([...(options.journeys.includes('shopper') ? options.fixtures : []), ...(rackApp ? [RACK_FIXTURE] : [])])];
    for (const f of imagingFixtures) imagings[f] = await startImaging({ personPath: join(FIXTURES, TRY_ONS[f].person), resultPath: join(FIXTURES, TRY_ONS[f].result) });
    const draw = options.recordNetwork ? await standIns(imagings[imagingFixtures[0]]) : null;
    const everything = options.ids.length === Object.keys(DEVICES).length && options.fixtures.length === FIXTURE_IDS.length && options.journeys.length === JOURNEYS.length;
    const network = await openNetworkFixtures(NETWORK_FIXTURES, { record: options.recordNetwork, draw, refresh: everything });
    if (options.journeys.includes('shopper')) {
      for (const f of options.fixtures) {
        for (const [i, id] of options.ids.entries()) {
          const live = options.live && f === 'seated' && i === 0;
          report.devices.push(await runOne({ id, fixture: TRY_ONS[f], imaging: imagings[f], live, options, app, network, browsers }));
        }
      }
    }
    if (rackApp) for (const id of options.ids) report.devices.push(await runRackOne({ id, imaging: imagings[RACK_FIXTURE], options, app: rackApp, network, browsers }));
    report.rack = rackSummary(report.devices);
    report.failures = report.devices.flatMap((d) => d.failures.map((f) => `${d.id}: ${f}`));
    report.ok = report.devices.length > 0 && report.failures.length === 0;
    report.finishedAt = new Date().toISOString();
    if (options.recordNetwork) report.networkFixtures = await saveRecording(network, report, options);
  } finally {
    await Promise.all(Object.values(browsers).map((b) => b.close()));
    await Promise.all(Object.values(imagings).map((im) => im.close()));
    await app.close();
    await rackApp?.close();
  }
  const file = await writeReport(options.outDir, withoutServer(report, options.server));
  if (report.rack) console.log(`\n${report.rack.line}`);
  console.log(`${report.rack ? '' : '\n'}${report.ok ? 'PASS' : 'FAIL'}: ${report.devices.filter((d) => d.ok).length}/${report.devices.length} devices · ${relative(process.cwd(), file)}`);
  return report.ok ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`verify could not run: ${err?.stack ?? err}`);
    process.exit(2);
  },
);
