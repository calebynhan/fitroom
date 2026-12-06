import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative } from 'node:path';

const UNIQLO = 'https://image.uniqlo.com';
const FIXTURE_HOSTS = { 'image.uniqlo.com': 'uniqlo', 'fonts.googleapis.com': 'fonts', 'fonts.gstatic.com': 'fonts' };
const DRAWN_HOSTS = new Set(['image.uniqlo.com']);
const KEPT_HEADERS = ['content-type', 'access-control-allow-origin'];
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/avif': '.avif', 'text/css': '.css', 'font/woff2': '.woff2', 'font/woff': '.woff' };
function sniffExt(body) {
  const head = body.subarray(0, 12);
  if (head.subarray(0, 4).toString('latin1') === 'wOF2') return '.woff2';
  if (head.subarray(0, 4).toString('latin1') === 'wOFF') return '.woff';
  if (head[0] === 0xff && head[1] === 0xd8) return '.jpg';
  if (head.subarray(1, 4).toString('latin1') === 'PNG') return '.png';
  if (head.subarray(8, 12).toString('latin1') === 'WEBP') return '.webp';
  if (head.subarray(4, 12).toString('latin1') === 'ftypavif') return '.avif';
  return null;
}
const INDEX = 'index.json';
const RECORD_HINT = 'cd web && npm run verify -- --record-network';

export function upstreamOf(href, appOrigin) {
  const url = new URL(href);
  if (url.origin === appOrigin) return url.pathname.startsWith('/uniqlo/') ? `${UNIQLO}${url.pathname.slice('/uniqlo'.length)}${url.search}` : null;
  return FIXTURE_HOSTS[url.host] && url.protocol === 'https:' ? url.href : null;
}

export function fileFor(upstream, type, body = Buffer.alloc(0)) {
  const url = new URL(upstream);
  const hash = createHash('sha256').update(upstream).digest('hex').slice(0, 10);
  const ext = sniffExt(body) ?? EXT[type.split(';')[0].trim()] ?? (extname(url.pathname) || '.bin');
  const base = basename(url.pathname, extname(url.pathname)).replace(/[^A-Za-z0-9_.-]+/g, '-').slice(0, 60) || 'index';
  return `${FIXTURE_HOSTS[url.host]}/${base}-${hash}${ext}`;
}

export async function openNetworkFixtures(dir, { record = false, draw = null, refresh = true } = {}) {
  const index = JSON.parse(await readFile(join(dir, INDEX), 'utf8').catch(() => '{"entries":{}}'));
  const known = index.entries ?? {};
  const used = {};

  async function fulfillFrom(route, entry) {
    return route.fulfill({ status: entry.status, headers: entry.headers, body: await readFile(join(dir, entry.file)) });
  }

  async function serve(route, upstream, log) {
    const entry = known[upstream];
    if (!entry) {
      log.problems.push(`network: no fixture for ${upstream} (record it: ${RECORD_HINT})`);
      return route.abort('blockedbyclient');
    }
    log.served += 1;
    return fulfillFrom(route, entry);
  }

  async function fetchUpstream(route, upstream) {
    if (DRAWN_HOSTS.has(new URL(upstream).host)) {
      if (!draw) throw new Error(`${new URL(upstream).host} files are drawn, never fetched: nothing to draw with`);
      return draw(upstream);
    }
    const response = await route.fetch({ url: upstream, timeout: 30_000 });
    const all = response.headers();
    return { status: response.status(), headers: Object.fromEntries(KEPT_HEADERS.filter((h) => all[h]).map((h) => [h, all[h]])), body: await response.body() };
  }

  async function recordAndServe(route, upstream, log) {
    if (used[upstream]) {
      log.served += 1;
      return fulfillFrom(route, used[upstream]);
    }
    if (!refresh && known[upstream]) {
      used[upstream] = known[upstream];
      log.served += 1;
      return fulfillFrom(route, known[upstream]);
    }
    const { status, headers, body } = await fetchUpstream(route, upstream);
    const entry = { status, headers, file: fileFor(upstream, headers['content-type'] ?? '', body) };
    await mkdir(dirname(join(dir, entry.file)), { recursive: true });
    await writeFile(join(dir, entry.file), body);
    used[upstream] ??= entry;
    log.recorded += 1;
    return fulfillFrom(route, used[upstream]);
  }

  return {
    record,
    async install(context, { origin, allow = [] }) {
      const log = { served: 0, recorded: 0, blocked: [], problems: [] };
      await context.route('**/*', async (route) => {
        const href = route.request().url();
        const upstream = upstreamOf(href, origin);
        if (upstream) {
          return (record ? recordAndServe(route, upstream, log) : serve(route, upstream, log)).catch((err) => {
            log.problems.push(`network: ${upstream}: ${err.message.split('\n')[0]}`);
            return route.abort('failed').catch(() => undefined);
          });
        }
        if (new URL(href).origin === origin || allow.includes(new URL(href).origin)) return route.fallback();
        log.blocked.push(href.slice(0, 200));
        log.problems.push(`network: blocked ${href.slice(0, 200)} (verify's mock mode runs offline: mock it or keep it as a fixture)`);
        return route.abort('blockedbyclient');
      });
      return log;
    },
    async save({ complete }) {
      if (!record) return null;
      const entries = Object.fromEntries(Object.entries(complete ? used : { ...known, ...used }).sort(([a], [b]) => a.localeCompare(b)));
      await writeFile(join(dir, INDEX), `${JSON.stringify({ recordedAt: new Date().toISOString(), entries }, null, 2)}\n`);
      const keep = new Set(Object.values(entries).map((e) => e.file));
      const removed = [];
      for (const folder of new Set(Object.values(FIXTURE_HOSTS))) {
        for (const name of await readdir(join(dir, folder)).catch(() => [])) {
          const file = `${folder}/${name}`;
          if (!keep.has(file)) {
            await rm(join(dir, file));
            removed.push(file);
          }
        }
      }
      return { entries: Object.keys(entries).length, removed, index: relative(process.cwd(), join(dir, INDEX)) };
    },
  };
}
