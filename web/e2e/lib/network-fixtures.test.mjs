import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileFor, openNetworkFixtures, upstreamOf } from './network-fixtures.mjs';

const APP = 'http://localhost:5180';
const SHOT = 'https://image.uniqlo.com/UQ/ST3/WesternCommon/imagesgoods/422992/item/goods_09_422992_3x4.jpg';
const CSS = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500&display=swap';

describe('upstreamOf', () => {
  it('reads the app’s /uniqlo/ path as the image it proxies, query included', () => {
    expect(upstreamOf(`${APP}/uniqlo/UQ/ST3/WesternCommon/imagesgoods/422992/item/goods_09_422992_3x4.jpg`, APP)).toBe(SHOT);
    expect(upstreamOf(`${APP}/uniqlo/a.jpg?width=600`, APP)).toBe('https://image.uniqlo.com/a.jpg?width=600');
  });
  it('keeps UNIQLO and Google Fonts URLs as they are', () => {
    expect(upstreamOf(SHOT, APP)).toBe(SHOT);
    expect(upstreamOf(CSS, APP)).toBe(CSS);
    expect(upstreamOf('https://fonts.gstatic.com/s/inter/v20/x.woff2', APP)).toBe('https://fonts.gstatic.com/s/inter/v20/x.woff2');
  });
  it('leaves the app’s own requests and every other host alone', () => {
    expect(upstreamOf(`${APP}/src/main.tsx`, APP)).toBeNull();
    expect(upstreamOf(`${APP}/catalog.json`, APP)).toBeNull();
    expect(upstreamOf('https://example.com/uniqlo/a.jpg', APP)).toBeNull();
    expect(upstreamOf('https://fitroom-woad.vercel.app/uniqlo/a.jpg', APP)).toBeNull();
    expect(upstreamOf('http://image.uniqlo.com/a.jpg', APP)).toBeNull();
  });
});

describe('fileFor', () => {
  it('names a file by host folder, readable base, a hash of the URL and the type', () => {
    expect(fileFor(SHOT, 'image/jpeg')).toMatch(/^uniqlo\/goods_09_422992_3x4-[0-9a-f]{10}\.jpg$/);
    expect(fileFor(CSS, 'text/css; charset=utf-8')).toMatch(/^fonts\/css2-[0-9a-f]{10}\.css$/);
    expect(fileFor('https://fonts.gstatic.com/s/inter/v20/abc.woff2', 'font/woff2')).toMatch(/^fonts\/abc-[0-9a-f]{10}\.woff2$/);
  });
  it('takes the extension from the bytes when the header or the URL says otherwise', () => {
    const avif = Buffer.from([0, 0, 0, 0x1c, ...Buffer.from('ftypavif')]);
    expect(fileFor(SHOT, 'image/avif', avif)).toMatch(/\.avif$/);
    expect(fileFor('https://fonts.gstatic.com/l/font?kit=abc&v=v20', 'text/html; charset=utf-8', Buffer.from('wOF2....'))).toMatch(/^fonts\/font-[0-9a-f]{10}\.woff2$/);
  });
  it('gives the same path with different queries different files', () => {
    expect(fileFor(`${CSS}&x=1`, 'text/css')).not.toBe(fileFor(CSS, 'text/css'));
  });
});

/** A browser context that keeps its one route handler, and a route for `href`. */
function fakeContext() {
  const handlers = [];
  return { handlers, route: async (_pattern, handler) => handlers.push(handler) };
}
function fakeRoute(href, response = null) {
  return {
    request: () => ({ url: () => href }),
    fulfill: vi.fn(async () => undefined),
    abort: vi.fn(async () => undefined),
    fallback: vi.fn(async () => undefined),
    fetch: vi.fn(async () => response),
  };
}

describe('openNetworkFixtures', () => {
  let dir;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'fitroom-net-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function withFixture() {
    await mkdir(join(dir, 'uniqlo'));
    await writeFile(join(dir, 'uniqlo', 'shot.jpg'), 'JPEG');
    const entries = { [SHOT]: { status: 200, headers: { 'content-type': 'image/jpeg' }, file: 'uniqlo/shot.jpg' } };
    await writeFile(join(dir, 'index.json'), JSON.stringify({ entries }));
  }

  it('serves a kept response for both ways the app asks for it', async () => {
    await withFixture();
    const context = fakeContext();
    const log = await (await openNetworkFixtures(dir)).install(context, { origin: APP });
    for (const href of [SHOT, `${APP}/uniqlo/UQ/ST3/WesternCommon/imagesgoods/422992/item/goods_09_422992_3x4.jpg`]) {
      const route = fakeRoute(href);
      await context.handlers[0](route);
      expect(route.fulfill).toHaveBeenCalledWith({ status: 200, headers: { 'content-type': 'image/jpeg' }, body: Buffer.from('JPEG') });
    }
    expect(log).toMatchObject({ served: 2, recorded: 0, problems: [] });
  });

  it('refuses a missing fixture and says how to record it', async () => {
    await withFixture();
    const context = fakeContext();
    const log = await (await openNetworkFixtures(dir)).install(context, { origin: APP });
    const route = fakeRoute('https://image.uniqlo.com/other.jpg');
    await context.handlers[0](route);
    expect(route.abort).toHaveBeenCalledWith('blockedbyclient');
    expect(route.fetch).not.toHaveBeenCalled();
    expect(log.problems).toEqual([expect.stringMatching(/^network: no fixture for https:\/\/image\.uniqlo\.com\/other\.jpg \(record it: .*--record-network\)$/)]);
  });

  it('lets an allowed origin through to the network and nothing else of that kind', async () => {
    const context = fakeContext();
    const log = await (await openNetworkFixtures(dir)).install(context, { origin: APP, allow: ['https://tryon.example'] });
    const server = fakeRoute('https://tryon.example/gradio_api/queue/join');
    const other = fakeRoute('https://tryon.example.evil.test/gradio_api/queue/join');
    await context.handlers[0](server);
    await context.handlers[0](other);
    expect(server.fallback).toHaveBeenCalled();
    expect(other.abort).toHaveBeenCalledWith('blockedbyclient');
    expect(log.problems).toHaveLength(1);
  });

  it('refuses any other host and lets the app’s own requests through', async () => {
    const context = fakeContext();
    const log = await (await openNetworkFixtures(dir)).install(context, { origin: APP });
    const outside = fakeRoute('https://va.vercel-scripts.com/v1/script.js');
    const own = fakeRoute(`${APP}/catalog.json`);
    await context.handlers[0](outside);
    await context.handlers[0](own);
    expect(outside.abort).toHaveBeenCalledWith('blockedbyclient');
    expect(own.fallback).toHaveBeenCalled();
    expect(log.blocked).toEqual(['https://va.vercel-scripts.com/v1/script.js']);
    expect(log.problems).toHaveLength(1);
  });

  it('records from the real host, then keeps exactly what a complete run used', async () => {
    await withFixture();
    await writeFile(join(dir, 'uniqlo', 'stale.jpg'), 'OLD');
    const fixtures = await openNetworkFixtures(dir, { record: true });
    const context = fakeContext();
    const log = await fixtures.install(context, { origin: APP });
    const response = { status: () => 200, headers: () => ({ 'content-type': 'text/css; charset=utf-8', 'set-cookie': 'x' }), body: async () => Buffer.from('@font-face{}') };
    const route = fakeRoute(CSS, response);
    await context.handlers[0](route);
    expect(route.fetch).toHaveBeenCalledWith({ url: CSS, timeout: 30_000 });
    expect(route.fulfill).toHaveBeenCalledWith({ status: 200, headers: { 'content-type': 'text/css; charset=utf-8' }, body: Buffer.from('@font-face{}') });
    expect(log.recorded).toBe(1);
    const again = fakeRoute(CSS, response); // another device asks: served from the recording, not fetched again
    await context.handlers[0](again);
    expect(again.fetch).not.toHaveBeenCalled();
    expect(again.fulfill).toHaveBeenCalledWith(route.fulfill.mock.calls[0][0]);
    expect(log).toMatchObject({ recorded: 1, served: 1 });

    const saved = await fixtures.save({ complete: true });
    const index = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8'));
    expect(Object.keys(index.entries)).toEqual([CSS]); // the shot wasn't asked for in this run
    expect(saved.removed.sort()).toEqual(['uniqlo/shot.jpg', 'uniqlo/stale.jpg']);
    expect(await readdir(join(dir, 'fonts'))).toEqual([index.entries[CSS].file.slice('fonts/'.length)]);
  });

  it('draws UNIQLO’s photos when recording and never fetches them', async () => {
    const draw = vi.fn(async () => ({ status: 200, headers: { 'content-type': 'image/jpeg' }, body: Buffer.from([0xff, 0xd8, 0xff, 0xe0]) }));
    const fixtures = await openNetworkFixtures(dir, { record: true, draw });
    const context = fakeContext();
    const log = await fixtures.install(context, { origin: APP });
    const route = fakeRoute(`${APP}/uniqlo/UQ/ST3/WesternCommon/imagesgoods/422992/item/goods_09_422992_3x4.jpg`);
    await context.handlers[0](route);
    expect(draw).toHaveBeenCalledWith(SHOT);
    expect(route.fetch).not.toHaveBeenCalled();
    expect(log).toMatchObject({ recorded: 1, problems: [] });
    const saved = await fixtures.save({ complete: true });
    expect(saved.entries).toBe(1);
    expect(await readdir(join(dir, 'uniqlo'))).toEqual([expect.stringMatching(/^goods_09_422992_3x4-[0-9a-f]{10}\.jpg$/)]);
  });

  it('refuses to record UNIQLO’s photos with nothing to draw them with', async () => {
    const context = fakeContext();
    const log = await (await openNetworkFixtures(dir, { record: true })).install(context, { origin: APP });
    const route = fakeRoute(SHOT, { status: () => 200, headers: () => ({}), body: async () => Buffer.from('real photo') });
    await context.handlers[0](route);
    expect(route.fetch).not.toHaveBeenCalled();
    expect(route.abort).toHaveBeenCalledWith('failed');
    expect(log.problems).toEqual([expect.stringMatching(/image\.uniqlo\.com files are drawn, never fetched/)]);
  });

  it('keeps earlier fixtures when a recording covered only some devices', async () => {
    await withFixture();
    const fixtures = await openNetworkFixtures(dir, { record: true });
    const saved = await fixtures.save({ complete: false });
    expect(saved).toMatchObject({ entries: 1, removed: [] });
  });
});
