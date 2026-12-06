import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

process.env.MCP_EVENT_LOGS = '0';
import { importProduct } from './_lib/brands/importProduct';
import type { CatalogItem } from './_lib/fit/catalogItem';
import { fitCard } from './_lib/fit/fitCard';
import { EMPTY_PROFILE, fitPrefs, sizingBody, type Profile, type Sizing } from './_lib/fit/profile';
import { sizeAdvice, sizePair } from './_lib/fit/sizing';
import { catalogItems } from './_lib/mcp/catalog';
import { memoryStore } from './_lib/mcp/quota';
import { createServer, WIDGET_URI } from './_lib/mcp/server';
import type { TryOnDeps } from './_lib/mcp/tryOn';
import { POST } from './mcp';

const fixture = (name: string) => readFileSync(join(__dirname, '_lib', 'brands', 'fixtures', name), 'utf8');

const PAGES: [RegExp, string][] = [
  [/bananarepublic\.gap\.com\/browse\/product\.do\?pid=834994312$/, 'br-women-tee.html'],
  [/bananarepublic\.gap\.com\/browse\/product\.do\?pid=811426012$/, 'br-men-tee.html'],
  [/bananarepublic\.gap\.com\/browse\/product\.do\?pid=817422082$/, 'br-men-sweater.html'],
  [/bananarepublic\.gap\.com\/browse\/product\.do\?pid=649161022$/, 'br-men-chino.html'],
  [/\/data\/br\/us_charts\.js$/, 'br-us_charts.json'],
  [/\/data\/br\/current\/menShirts\.js$/, 'br-chart-menShirts.json'],
  [/\/data\/br\/current\/menPants\.js$/, 'br-chart-menPants.json'],
  [/\/data\/br\/current\/womenTops(-visual)?\.js$/, 'br-chart-womenTops.json'],
  [/bananarepublic\.gap\.com\/browse\/product\.do\?pid=873161002$/, 'br-women-dress.html'],
  [/\/data\/br\/current\/womenDresses\.js$/, 'br-chart-womenDresses.json'],
  [/us\.brandymelville\.com\/products\/taya-tank\.js$/, 'brandy-taya-tank.json'],
  [/us\.brandymelville\.com\/products\/imogen-top\.js$/, 'brandy-imogen-top.json'],
  [/us\.brandymelville\.com\/products\/anastasia-sweatpants-8\.js$/, 'brandy-anastasia-sweatpants-8.json'],
  [/www\.quince\.com\/men\/100-organic-cotton-crewneck-sweater$/, 'quince-men-sweater.html'],
  [/www\.quince\.com\/women\/mongolian-cashmere-oversized-crewneck$/, 'quince-women-sweater.html'],
];

const LINKS = {
  brWomenTee: 'https://bananarepublic.gap.com/browse/product.do?pid=834994312',
  brMenTee: 'https://bananarepublic.gap.com/browse/product.do?pid=811426012',
  brMenSweater: 'https://bananarepublic.gap.com/browse/product.do?pid=817422082',
  brMenChino: 'https://bananarepublic.gap.com/browse/product.do?pid=649161022',
  brWomenDress: 'https://bananarepublic.gap.com/browse/product.do?pid=873161002',
  brandyTop: 'https://us.brandymelville.com/products/imogen-top',
  brandyTank: 'https://us.brandymelville.com/products/taya-tank',
  brandySweatpants: 'https://us.brandymelville.com/products/anastasia-sweatpants-8',
  quinceMen: 'https://www.quince.com/men/100-organic-cotton-crewneck-sweater?color=heather-navy',
  quinceWomen: 'https://www.quince.com/women/mongolian-cashmere-oversized-crewneck',
};

const fetched: string[] = [];
beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      fetched.push(url);
      const hit = PAGES.find(([re]) => re.test(url));
      return hit ? new Response(fixture(hit[1])) : new Response('', { status: 404 });
    }),
  );
});
afterAll(() => vi.unstubAllGlobals());

const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
});

async function client(): Promise<Client> {
  const c = new Client({ name: 'test', version: '1.0.0' });
  await c.connect(new StreamableHTTPClientTransport(new URL('https://fitroom.test/api/mcp'), { fetch: (url, init) => POST(new Request(url, init)) }));
  clients.push(c);
  return c;
}

const call = async (c: Client, name: string, args: Record<string, unknown>) => (await c.callTool({ name, arguments: args })) as CallToolResult;
const text = (r: CallToolResult) => (r.content[0] as { text: string }).text;
const sc = (r: CallToolResult) => r.structuredContent as Record<string, any>;

async function brandItem(link: string): Promise<CatalogItem> {
  const res = await importProduct(link);
  if (!res.ok) throw new Error(res.body.error);
  return res.item;
}

interface Person {
  sizing: Sizing;
  heightCm: number;
  weightKg: number;
  chestCm?: number;
  waistCm?: number;
}

const PEOPLE: Person[] = [
  { sizing: 'women', heightCm: 160, weightKg: 52 },
  { sizing: 'women', heightCm: 168, weightKg: 68 },
  { sizing: 'women', heightCm: 175, weightKg: 85 },
  { sizing: 'women', heightCm: 163, weightKg: 60, chestCm: 90, waistCm: 72 },
  { sizing: 'men', heightCm: 170, weightKg: 62 },
  { sizing: 'men', heightCm: 183, weightKg: 82 },
  { sizing: 'men', heightCm: 190, weightKg: 105, chestCm: 112 },
];

function webAdvice(item: CatalogItem, person: Person) {
  const profile: Profile = { ...EMPTY_PROFILE, units: 'metric', sizing: person.sizing, heightCm: person.heightCm, weightKg: person.weightKg, chestCm: person.chestCm ?? null, waistCm: person.waistCm ?? null };
  const body = sizingBody(profile)!;
  const prefs = fitPrefs(profile)[item.slot];
  const advice = sizeAdvice(item, body, prefs);
  const pair = sizePair(undefined, advice);
  const sizes = advice ? [advice.size, pair?.compare].filter((s): s is string => typeof s === 'string') : [];
  return { advice, card: advice ? fitCard(item, sizes, body, 'metric', prefs) : null };
}

describe("the plugin sizes with the website's code: women's sizing and other brands' links", () => {
  it('matches sizeAdvice and fitCard word for word, for women and men, on every catalog item and every saved brand page', async () => {
    const c = await client();
    const cases: { product: string; item: CatalogItem }[] = catalogItems().map((item) => ({ product: item.id, item }));
    for (const link of Object.values(LINKS)) cases.push({ product: link, item: await brandItem(link) });
    expect(cases.filter((x) => x.item.brand).length).toBe(10);
    expect(cases.map((x) => x.item.shape)).toEqual(expect.arrayContaining(['dress', 'tank']));
    let compared = 0;
    for (const { product, item } of cases) {
      for (const person of PEOPLE) {
        const args = { product, units: 'metric', sizing: person.sizing, height: person.heightCm, weight: person.weightKg, ...(person.chestCm ? { chest: person.chestCm } : {}), ...(person.waistCm ? { waist: person.waistCm } : {}) };
        const r = await call(c, 'recommend_size', args);
        const web = webAdvice(item, person);
        const label = `${item.name} / ${JSON.stringify(person)}`;
        expect(r.isError, label).toBeFalsy();
        expect(sc(r).sizing, label).toBe(person.sizing);
        expect(sc(r).size, label).toBe(web.advice?.size ?? null);
        if (web.advice) expect(sc(r).text, label).toBe(web.advice.text);
        expect(sc(r).card, label).toEqual(web.card);
        compared += 1;
      }
    }
    expect(compared).toBe(cases.length * PEOPLE.length);
  });

  it("a women's Banana Republic tee: bust wording, women's estimates, the brand's own name and buy link", async () => {
    const c = await client();
    const r = await call(c, 'recommend_size', { product: LINKS.brWomenTee, sizing: 'women', height: 64, weight: 130 });
    expect(r.isError).toBeFalsy();
    expect(sc(r).product).toMatchObject({ brand: 'Banana Republic', id: 'br:834994' });
    expect(sc(r).product.url).toMatch(/^https:\/\/bananarepublic\.gap\.com\/browse\/product\.do\?pid=\d{9}$/);
    expect(sc(r).estimated).toEqual(['bust']);
    expect(sc(r).card.rows[0].label).toBe('Bust room');
    expect(sc(r).text).toMatch(/your bust is estimated.*measure your bust to be sure/);
    const typed = await call(c, 'recommend_size', { product: LINKS.brWomenTee, sizing: 'women', height: 64, weight: 130, bust: 35, fit: 'relaxed' });
    expect(text(typed)).toContain("Banana Republic's chart");
    expect(text(r)).toContain('Buy at Banana Republic: https://bananarepublic.gap.com/');
    expect(text(r)).not.toContain('UNIQLO');
  });

  it("a women's piece without a sizing choice is sized as women's and says so; a typed bust counts as the chest", async () => {
    const c = await client();
    const unsaid = await call(c, 'recommend_size', { product: LINKS.brWomenTee, height: 64, weight: 130 });
    expect(sc(unsaid).sizing).toBe('women');
    expect(text(unsaid)).toContain("Sized as women's (a women's piece)");
    const said = await call(c, 'recommend_size', { product: LINKS.brWomenTee, sizing: 'men', height: 64, weight: 130 });
    expect(sc(said).sizing).toBe('men');
    expect(text(said)).not.toContain("Sized as women's");
    const bust = await call(c, 'recommend_size', { product: LINKS.brWomenTee, sizing: 'women', height: 64, weight: 130, bust: 35 });
    expect(sc(bust).estimated).toEqual([]);
    const tooBig = await call(c, 'recommend_size', { product: LINKS.brWomenTee, sizing: 'women', height: 64, weight: 130, bust: 300 });
    expect(text(tooBig)).toMatch(/^Bust 300 in is outside/);
  });

  it('a Brandy Melville one-size top: judged on the garment, no second size to compare', async () => {
    const c = await client();
    const fits = await call(c, 'recommend_size', { product: LINKS.brandyTop, sizing: 'women', units: 'metric', height: 160, weight: 50, bust: 78 });
    expect(sc(fits)).toMatchObject({ size: 'XS/S', compare: null });
    expect(sc(fits).text).toBe('One size (XS/S): it fits you.');
    expect(sc(fits).product.brand).toBe('Brandy Melville');
    const small = await call(c, 'recommend_size', { product: LINKS.brandyTop, sizing: 'women', units: 'metric', height: 170, weight: 90 });
    expect(sc(small).text).toMatch(/^Runs small for you: one size \(XS\/S\), 72 cm round the bust/);
  });

  it('a Quince sweater: the page gives no size chart, so it says plainly there is no size, and keeps the colour of the link', async () => {
    const c = await client();
    const r = await call(c, 'recommend_size', { product: LINKS.quinceMen, height: 70, weight: 160 });
    expect(r.isError).toBeFalsy();
    expect(sc(r).size).toBeNull();
    expect(sc(r).text).toBe("FitRoom can't recommend a size: Quince's page gives no size chart it can read. Check the size guide on the product page.");
    expect(sc(r).product.color.code).toBe('heather-navy');
    expect(sc(r).buyUrl).toBe('https://www.quince.com/men/100-organic-cotton-crewneck-sweater?color=heather-navy');
    expect(text(r)).not.toMatch(/Estimated from height|Sized as women's/);
    const women = await call(c, 'recommend_size', { product: LINKS.quinceWomen, height: 65, weight: 135 });
    expect(text(women)).not.toMatch(/Estimated from height|Sized as women's/);
    const chart = await call(c, 'size_chart', { product: LINKS.quinceMen });
    expect(chart.isError).toBe(true);
    expect(text(chart)).toContain("Quince's page gives no size chart FitRoom can read");
  });

  it("size_chart on a women's tee: bust, natural waist and hips, and a bust looked up by the brand's chart", async () => {
    const c = await client();
    const r = await call(c, 'size_chart', { product: LINKS.brWomenTee, bust: 35 });
    expect(r.isError).toBeFalsy();
    const chart = sc(r).charts[0];
    expect(chart.columns.slice(0, 3)).toEqual(['Bust (body)', 'Natural waist (body)', 'Hips (body)']);
    expect(chart.match.text).toMatch(/^A 35 in bust is an? \S+ by Banana Republic's chart\.$/);
    expect(sc(r).fitLabel).toBeNull();
    expect(text(r)).toContain("Banana Republic's size chart");
    expect(text(r)).toContain('Banana Republic page: https://bananarepublic.gap.com/');

    const pants = await call(c, 'size_chart', { product: LINKS.brandySweatpants, waist: 28 });
    expect(sc(pants).charts[0].columns).toContain('Waist (garment)');
    expect(sc(pants).charts[0].match.text).toMatch(/one size \(S\), going by the garment's own measurements\.$/);
  });

  it("serves the widget at a new URI, with the brands' photo hosts in its CSP", async () => {
    const c = await client();
    expect(WIDGET_URI).toBe('ui://fitroom/fitting-room-v3.html');
    const { contents } = await c.readResource({ uri: WIDGET_URI });
    const domains: string[] = (contents[0] as any)._meta.ui.csp.resourceDomains;
    for (const host of ['https://image.uniqlo.com', 'https://bananarepublic.gap.com', 'https://cdn.shopify.com', 'https://images.quince.com', 'https://static.nike.com']) {
      expect(domains).toContain(host);
    }
    expect((contents[0] as any).text).toContain("'View at ' + brandOf(p)");
  });

  it('a link to a page FitRoom does not read is never fetched', async () => {
    const c = await client();
    fetched.length = 0;
    const r = await call(c, 'recommend_size', { product: 'https://example.com/products/tee', height: 70, weight: 160 });
    expect(r.isError).toBe(true);
    expect(fetched.some((u) => u.includes('example.com'))).toBe(false);
  });

  it("try_on puts on a brand's piece from its link, with the garment photo from the brand's own image host", async () => {
    const t = await tryOnClient();
    const r = await tryOnCall(t.c, { top: { product: LINKS.brandyTop } });
    expect(sc(r)).toMatchObject({ kind: 'tryon', status: 'ok' });
    expect(t.runs).toEqual(['tops']);
    expect(t.asked.some((u) => u.startsWith('https://cdn.shopify.com/'))).toBe(true);
    expect(r._meta?.['fitroom/photo']).toBe('data:image/jpeg;base64,/9j/DONE');
  });

  it('a dress: sized by bust, waist and hips with where it ends, charted with them, and tried on alone as one piece', async () => {
    const c = await client();
    const size = await call(c, 'recommend_size', { product: LINKS.brWomenDress, height: 65, weight: 135, bust: 35 });
    expect(sc(size).card.rows.map((row: any) => row.label)).toEqual(['Bust room', 'Waist', 'Hip room', 'Length']);
    expect(text(size)).toContain('(at the ankle)');
    const chart = await call(c, 'size_chart', { product: LINKS.brWomenDress, bust: 35 });
    expect(sc(chart).charts[0].columns).toEqual(['Bust (body)', 'Natural waist (body)', 'Hips (body)', 'Length']);
    expect(text(chart)).toContain("A 35 in bust is an S by Banana Republic's chart.");
    const t = await tryOnClient();
    const alone = await tryOnCall(t.c, { top: { product: LINKS.brWomenDress } });
    expect(sc(alone).status).toBe('ok');
    expect(t.runs).toEqual(['one-pieces']);
    const withBottoms = await tryOnCall(t.c, { top: { product: LINKS.brWomenDress }, bottom: { product: LINKS.brandySweatpants } });
    expect(text(withBottoms)).toContain("is a dress: it's the whole outfit, so it goes on alone");
    const asBottom = await tryOnCall(t.c, { bottom: { product: LINKS.brWomenDress } });
    expect(text(asBottom)).toContain('is a dress; pass it as "top"');
    expect(t.runs).toEqual(['one-pieces']);
  });
});

async function tryOnClient() {
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  const asked: string[] = [];
  const runs: string[] = [];
  let clock = 1_800_000_000_000;
  const deps: TryOnDeps = {
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    fetch: async (input, init) => {
      const url = String(input);
      asked.push(url);
      if (/^https:\/\/(files\.example\.com|cdn\.shopify\.com|bananarepublic\.gap\.com)\//.test(url) && !url.includes('product.do')) return new Response(JPEG);
      if (url === 'https://api.fashn.ai/v1/run') {
        runs.push(JSON.parse(String(init?.body)).inputs.category);
        return Response.json({ id: `p${runs.length}`, error: null });
      }
      if (/\/v1\/status\/p\d+$/.test(url)) return Response.json({ status: 'completed', output: ['data:image/jpeg;base64,/9j/DONE'] });
      return new Response('', { status: 404 });
    },
  };
  const server = createServer({ ip: '203.0.113.9', env: { FASHN_API_KEY: 'test-key' }, store: memoryStore(), deps });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const c = new Client({ name: 'test', version: '1.0.0' });
  await c.connect(b);
  clients.push(c);
  return { c, asked, runs };
}

let tryOnUser = 0;
async function tryOnCall(c: Client, garments: Record<string, unknown>): Promise<CallToolResult> {
  tryOnUser += 1;
  return (await c.callTool({
    name: 'try_on',
    arguments: { photo: { download_url: 'https://files.example.com/me.jpg' }, ...garments },
    _meta: { 'openai/subject': `v1/brand-user-${tryOnUser}` },
  })) as CallToolResult;
}
