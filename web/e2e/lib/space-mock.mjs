import { readFile } from 'node:fs/promises';

const SPACE_HOST = '[a-z0-9-]+\\.hf\\.space';
const HF_API = /^https:\/\/huggingface\.co\//;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function parseMultipart(body, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType ?? '');
  if (!m || !body) return [];
  const boundary = Buffer.from(`--${m[1] ?? m[2]}`);
  const parts = [];
  let start = body.indexOf(boundary);
  while (start !== -1) {
    const next = body.indexOf(boundary, start + boundary.length);
    if (next === -1) break;
    const part = body.subarray(start + boundary.length + 2, next - 2);
    const split = part.indexOf('\r\n\r\n');
    if (split !== -1) {
      const head = part.subarray(0, split).toString('utf8');
      const disposition = /content-disposition:[^\r\n]*name="([^"]*)"(?:;\s*filename="([^"]*)")?/i.exec(head);
      const type = /content-type:\s*([^\r\n]+)/i.exec(head)?.[1]?.trim() ?? 'application/octet-stream';
      if (disposition) parts.push({ name: disposition[1], filename: disposition[2] ?? null, type, bytes: part.subarray(split + 4) });
    }
    start = next;
  }
  return parts;
}

const sse = (messages) => messages.map((m) => `data: ${JSON.stringify(m)}\n\n`).join('');

const uploadShim = (host) => `(() => {
  const realFetch = window.fetch.bind(window);
  const UPLOAD = new RegExp(${JSON.stringify(`^https://${host}/gradio_api/upload(\\?|$)`)});
  const toBase64 = async (blob) => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  };
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input && input.url;
    if (!UPLOAD.test(url || '') || !(init && init.body instanceof FormData)) return realFetch(input, init);
    const blobs = init.body.getAll('files').filter((f) => f instanceof Blob);
    const files = await Promise.all(blobs.map(async (f) => ({ b64: await toBase64(f), type: f.type, name: f.name || 'blob' })));
    const paths = await window.__fitroomSpaceUpload(files);
    return new Response(JSON.stringify(paths), { status: 200, headers: { 'content-type': 'application/json' } });
  };
})();`;

export const hostPattern = (origin) => new URL(origin).host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function mockSpace(context, { imaging, origin, passMs, configPath, infoPath, uploadInPage = false, host = SPACE_HOST, bottomsUnchanged = false }) {
  const [config, info] = await Promise.all([readFile(configPath, 'utf8').then(JSON.parse), readFile(infoPath, 'utf8').then(JSON.parse)]);
  const uploads = new Map();
  const results = new Map();
  const pending = new Map();
  const passes = [];
  const requests = [];
  const problems = [];
  const stats = { atOnce: 0, maxAtOnce: 0 };
  let counter = 0;

  const cors = { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true', vary: 'origin' };
  const json = (route, status, body) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });

  const store = (files) =>
    files.map((f) => {
      counter += 1;
      const path = `/tmp/gradio/mock${counter}/${f.filename ?? 'blob'}`;
      uploads.set(path, { bytes: f.bytes, type: f.type });
      return path;
    });

  async function upload(route, request) {
    const files = parseMultipart(request.postDataBuffer(), request.headers()['content-type']);
    if (files.length === 0) return json(route, 400, { detail: 'no files' });
    if (files.some((f) => f.bytes.length === 0)) problems.push('mock: an upload reached the network without its file bytes');
    return json(route, 200, store(files));
  }

  async function runPass(root, payload) {
    const [person, garment, category, photoType] = payload.data ?? [];
    const personFile = uploads.get(person?.path);
    if (!personFile) throw new Error(`person image ${person?.path ?? '(none)'} was never uploaded`);
    if (!uploads.get(garment?.path)) throw new Error(`garment image ${garment?.path ?? '(none)'} was never uploaded`);
    const out = await imaging.answer(personFile.bytes, { unchanged: bottomsUnchanged && category === 'bottoms' });
    counter += 1;
    const path = `/tmp/gradio/result${counter}/image.jpg`;
    results.set(path, { bytes: out.bytes, type: out.type });
    passes.push({ category, photoType, kind: out.kind, crop: out.crop, box: out.box, cost: out.cost, output: out.output });
    if (out.kind === 'unmatched') problems.push(`mock: a ${category} crop (${out.crop.width}x${out.crop.height}) matched no region of the photo`);
    return {
      path,
      url: `${root}/gradio_api/file=${path}`,
      size: out.bytes.length,
      orig_name: 'image.jpg',
      mime_type: out.type,
      is_stream: false,
      meta: { _type: 'gradio.FileData' },
    };
  }

  async function join(route, request, root) {
    let payload;
    try {
      payload = request.postDataJSON();
    } catch {
      return json(route, 422, { detail: 'body is not JSON' });
    }
    const named = config.dependencies.find((d) => d.id === payload.fn_index);
    if (named?.api_name !== 'try_on') {
      problems.push(`mock: queue/join for fn_index ${payload.fn_index} (${named?.api_name ?? 'unknown'}), expected try_on`);
      return json(route, 422, { detail: 'unexpected endpoint' });
    }
    counter += 1;
    const eventId = `mock-event-${counter}`;
    stats.atOnce += 1;
    stats.maxAtOnce = Math.max(stats.maxAtOnce, stats.atOnce);
    const answer = runPass(root, payload);
    answer.catch((err) => problems.push(`mock: ${err.message}`));
    const list = pending.get(payload.session_hash) ?? [];
    pending.set(payload.session_hash, [...list, { eventId, answer }]);
    return json(route, 200, { event_id: eventId });
  }

  async function stream(route, url) {
    const session = url.searchParams.get('session_hash');
    const jobs = pending.get(session) ?? [];
    pending.delete(session);
    await sleep(passMs);
    const messages = [];
    for (const { eventId, answer } of jobs) {
      messages.push({ msg: 'estimation', event_id: eventId, rank: 0, queue_size: 1, rank_eta: passMs / 1000 });
      messages.push({ msg: 'process_starts', event_id: eventId, eta: passMs / 1000 });
      stats.atOnce -= 1;
      try {
        const file = await answer;
        messages.push({
          msg: 'process_completed',
          event_id: eventId,
          output: { data: [file], is_generating: false, duration: passMs / 1000, average_duration: passMs / 1000, render_config: null, changed_state_ids: [] },
          success: true,
        });
      } catch (err) {
        messages.push({ msg: 'process_completed', event_id: eventId, output: { error: `mock failed: ${err.message}` }, success: false });
      }
    }
    messages.push({ msg: 'close_stream', event_id: null });
    return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }, body: sse(messages) });
  }

  async function handle(route) {
    const request = route.request();
    const url = new URL(request.url());
    const root = url.origin;
    const path = url.pathname;
    requests.push({ method: request.method(), host: url.host, path: path.startsWith('/gradio_api/file=') ? '/gradio_api/file=…' : path });
    if (request.method() === 'OPTIONS') {
      return route.fulfill({
        status: 204,
        headers: { ...cors, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': request.headers()['access-control-request-headers'] ?? '*' },
      });
    }
    if (path === '/config') return json(route, 200, { ...config, root });
    if (path === '/gradio_api/info') return json(route, 200, info);
    if (path === '/gradio_api/upload' && request.method() === 'POST') return upload(route, request);
    if (path === '/gradio_api/queue/join' && request.method() === 'POST') return join(route, request, root);
    if (path === '/gradio_api/queue/data') return stream(route, url);
    if ((path === '/gradio_api/cancel' || path === '/gradio_api/reset') && request.method() === 'POST') return json(route, 200, { success: true });
    if (path.startsWith('/gradio_api/file=')) {
      const file = results.get(decodeURIComponent(path.slice('/gradio_api/file='.length)));
      if (!file) return json(route, 404, { detail: 'no such file' });
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': file.type }, body: file.bytes });
    }
    problems.push(`mock: unexpected ${request.method()} ${path}`);
    return json(route, 404, { detail: 'not mocked' });
  }

  if (uploadInPage) {
    await context.exposeBinding('__fitroomSpaceUpload', (_source, files) => {
      requests.push({ method: 'POST', host: '(in page)', path: '/gradio_api/upload' });
      return store(files.map((f) => ({ filename: f.name, type: f.type, bytes: Buffer.from(f.b64, 'base64') })));
    });
    await context.addInitScript({ content: uploadShim(host) });
  }
  await context.route(new RegExp(`^https://${host}/`), (route) =>
    handle(route).catch((err) => {
      problems.push(`mock: handler crashed on ${route.request().url()}: ${err.message}`);
      return route.abort('failed').catch(() => undefined);
    }),
  );
  await context.route(HF_API, (route) => {
    problems.push(`mock: the app called huggingface.co (${route.request().url()})`);
    return route.abort('blockedbyclient');
  });
  return { passes, requests, problems, stats };
}
