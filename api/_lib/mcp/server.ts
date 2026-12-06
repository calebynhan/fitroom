import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
  type CallToolResult,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { BRAND_IMAGE_ORIGINS, BRAND_NAMES } from '../brands/hosts';
import { brandName, colorLabel, isOnePiece, type CatalogItem } from '../fit/catalogItem';
import { createHash } from 'node:crypto';
import { chartSizes, formatSize, shortSize } from '../fit/sizing';
import { fromDisplay, LIMITS, type Units } from '../fit/profile';
import { callAccountTool, chargeTryOn, leftText, linkAccountResult, paid, withAccounts, type PluginAccount } from './accounts';
import { browseNotCovered, catalogItems, catalogueBrands, colorFromLink, COVERAGE, itemGender, KINDS, noCatalogueMessage, productCard, resolveColor, resolveProduct, searchCatalog, type Gender, type Kind, type ProductCard } from './catalog';
import { addReport, MIN_REPORTS, readReports, reportLine, VERDICTS, WHERE, type SizeReports, type Verdict, type Where } from './fitReports';
import { recordCall } from './metrics';
import { limitsFromEnv, reserve, reserveDaily, userKey } from './quota';
import { adviseSize, cardLines, chartLines, generalChartItem, matchSize, parseBody, sizeChartFor, type BodyInput } from './sizing';
import { storeFromEnv, type Store } from './store';
import { defaultDeps, fetchShopperPhoto, tryOnOutfit, tryOnStatus, type Garment, type TryOnDeps } from './tryOn';

export const SERVER_NAME = 'fitroom';
export const SERVER_VERSION = '1.0.0';
export const WIDGET_URI = 'ui://fitroom/fitting-room-v3.html';
export const WIDGET_MIME = 'text/html;profile=mcp-app';
const TRY_ON_BUDGET_MS = 48_000;
const OTHER_BRANDS = BRAND_NAMES.filter((b) => b !== 'UNIQLO');
const LINK_BRANDS = `${OTHER_BRANDS.slice(0, -1).join(', ')} and ${OTHER_BRANDS[OTHER_BRANDS.length - 1]}`;
const LINK_BRANDS_OR = `${OTHER_BRANDS.slice(0, -1).join(', ')} or ${OTHER_BRANDS[OTHER_BRANDS.length - 1]}`;
const PHOTO_META_KEY = 'fitroom/photo';
const andList = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names.join(''));
const CATALOGUE_BRANDS = andList(catalogueBrands());

export function instructionsFor(tools: Tool[]): string {
  const has = (name: string) => tools.some((t) => t.name === name);
  return [
    "FitRoom answers sizing questions for men's and women's T-shirts, tanks, sweaters, sweatshirts, shirts, dresses,",
    "jeans, chinos and other pants, shorts and skirts from the brand's own size chart: UNIQLO men's tees, sweaters and",
    `pants by name, any of these from a pasted product link (UNIQLO, ${LINK_BRANDS}), and anything find_clothes lists, by its ID.`,
    `To show pieces to choose from, use find_clothes: ${CATALOGUE_BRANDS}, men's and women's.`,
    "It gives the size to buy for the shopper's height and weight",
    '(plus any measurements they know) with how it will fit in numbers (recommend_size), and how an item is sized: true',
    'to size, runs small or big, what a size measures, which size for a chest, bust or waist (size_chart, no height or',
    "weight needed). Size women's pieces, and anyone who asks to be sized that way, with sizing \"women\" (bust, natural",
    'waist). Use these instead of web search, and never guess a size FitRoom didn\'t give. If FitRoom says a page gives',
    "no size chart or it doesn't cover an item (jackets, coats, hoodies, cardigans, swimwear, kids'), say so rather than",
    'guessing.',
    has('try_on') ? 'It can also put the clothes on a photo of the shopper themselves.' : null,
    'Repeat sizes and fit notes exactly as returned; when a size is marked as estimated or "between", say so.',
    has('report_fit') ? 'When the user says how an item they bought fits, record it with report_fit.' : null,
    'Never comment on how a person looks; describe only the clothes and the fit.',
  ]
    .filter(Boolean)
    .join(' ');
}

const ICON =
  'data:image/svg+xml;base64,' +
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 7.5V6.6a1.8 1.8 0 1 0-1.8-1.8"/><path d="M10 7.5 2.6 13.2c-.7.5-.3 1.6.5 1.6h13.8c.8 0 1.2-1.1.5-1.6L10 7.5Z"/></svg>',
  ).toString('base64');
const ICONS = [{ src: ICON, mimeType: 'image/svg+xml', sizes: ['any'] }];

let widgetCache: string | null = null;
const WIDGET_PATHS = ['api/_lib/mcp/widget.html', '../api/_lib/mcp/widget.html'];

export function widgetHtml(): string {
  if (widgetCache) return widgetCache;
  for (const rel of WIDGET_PATHS) {
    try {
      widgetCache = readFileSync(join(process.cwd(), rel), 'utf8');
      return widgetCache;
    } catch {
    }
  }
  throw new Error(`widget.html not found from ${process.cwd()}`);
}

function toolMeta(invoking: string, invoked: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ui: { resourceUri: WIDGET_URI, visibility: ['model', 'app'] },
    'openai/outputTemplate': WIDGET_URI,
    'openai/toolInvocation/invoking': invoking,
    'openai/toolInvocation/invoked': invoked,
    'openai/widgetAccessible': true,
    securitySchemes: [{ type: 'noauth' }],
    ...extra,
  };
}

const MEASURE = (what: string) => ({ type: 'number', description: `${what}, in inches (imperial) or cm (metric). Only if the shopper gave it.` });

const garmentSchema = (slot: string) => ({
  type: 'object',
  description: `The ${slot} to put on: from the catalog, a UNIQLO US link, or a product link from another brand FitRoom reads.`,
  properties: {
    product: { type: 'string', description: 'UNIQLO product ID (E453754-000), catalog name, an ID find_clothes gave (br:443576), or a product link (as pasted).' },
    color: { type: 'string', description: 'Colour name or code. Optional.' },
  },
  required: ['product'],
  additionalProperties: false,
});

export const TOOLS: Tool[] = [
  {
    name: 'recommend_size',
    title: 'Find my size',
    description:
      "The size to buy in a men's or women's T-shirt, tank, sweater, sweatshirt, shirt, dress, pants (jeans, chinos, " +
      "trousers), shorts or skirt for this shopper, from the brand's own size chart and their height and weight (chest " +
      'or bust, waist, hips, inseam make it exact; blanks are estimated), with a fit card comparing it with one other ' +
      'size in numbers (chest or bust room, where the hem lands, shoulders, sleeve, inseam) and what earlier buyers of ' +
      'that size reported. Use whenever ' +
      'someone asks what size to get, S or M, whether a size will fit them, or how it will fit them: UNIQLO by name or ' +
      `link, and product links from ${LINK_BRANDS} (one-size pieces are judged on the garment's own measurements). ` +
      "If you don't know their height and weight, ask for them " +
      '(questions about the item itself go to size_chart). Pass a pasted link as product, unchanged: it carries the ' +
      'colour. Repeat the size and its caveats exactly; the size to buy is `size`, not the size asked about. If the ' +
      'page gives no size chart, say FitRoom can\'t recommend a size; never guess one.',
    inputSchema: {
      type: 'object',
      properties: {
        product: { type: 'string', description: 'The product link exactly as pasted (keeps the colour), else an ID (UNIQLO E453754-000, or one find_clothes gave, such as br:443576) or a UNIQLO catalog name.' },
        color: { type: 'string', description: 'Colour name or code. Optional.' },
        units: { type: 'string', enum: ['imperial', 'metric'], description: 'imperial = inches and pounds (default), metric = cm and kg.' },
        sizing: {
          type: 'string',
          enum: ['men', 'women'],
          description:
            "Size the shopper as men's or women's: blank measurements are estimated from that sex's body proportions, and women's is worded bust and natural waist. From what the shopper says about themselves, not from the item; omitted = the item's line (women's items women's, else men's).",
        },
        height: { type: 'number', description: "Height: total inches (5'10\" = 70) or cm." },
        weight: { type: 'number', description: 'Weight in pounds or kg.' },
        chest: MEASURE('Chest circumference'),
        bust: MEASURE("Bust, round the fullest part (women's sizing; same as chest)"),
        waist: MEASURE("Waist circumference (women's sizing: the natural waist, the narrowest part)"),
        hips: MEASURE('Hip circumference'),
        inseam: MEASURE('Inseam (crotch to floor)'),
        fit: { type: 'string', enum: ['close', 'regular', 'relaxed'], description: 'How they like it to fit. Default regular.' },
        size: { type: 'string', description: 'A size they are considering ("M", "32"), to compare with the recommendation.' },
        ownGarment: {
          type: 'object',
          description: 'A top or pants of their own that fits well, measured laid flat. Beats the fit preference.',
          properties: {
            chestFlat: { type: 'number', description: 'Top: armpit to armpit, laid flat.' },
            length: { type: 'number', description: 'Top: high shoulder point to hem.' },
            hipsFlat: { type: 'number', description: 'Pants: across the hips, laid flat.' },
            inseam: { type: 'number', description: 'Pants: inseam.' },
          },
          additionalProperties: false,
        },
      },
      required: ['product', 'height', 'weight'],
      additionalProperties: false,
    },
    annotations: { title: 'Find my size', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    icons: ICONS,
    _meta: toolMeta('Checking the size chart', 'Size ready'),
  },
  {
    name: 'size_chart',
    title: 'Size chart',
    description:
      "How a men's or women's top, dress, pants, shorts or skirt is sized, from the brand's own size " +
      'chart: the body measurements each size is made for (bust, natural waist and hips for women\'s pieces), what the ' +
      'garment measures (chest, length, sleeve, waist, hips, inseam), how the cut runs (close, regular, relaxed) and what ' +
      'buyers reported. No height or weight needed. Use for "is it true to size", "does it run small or big", "should I ' +
      'size up or down", "what does a medium measure", "what size is a 40 inch chest / 34 inch bust / 32 inch waist", ' +
      `for UNIQLO by name or link, a product link from ${LINK_BRANDS_OR}, ` +
      "or (without a product) UNIQLO men's tops or pants in general. Prefer it to web search. For the size a " +
      'particular person should buy, recommend_size with their height and weight.',
    inputSchema: {
      type: 'object',
      properties: {
        product: { type: 'string', description: 'Product link (as pasted), or UNIQLO ID or name. Omit for UNIQLO men\'s tops or pants in general.' },
        kind: { type: 'string', enum: ['top', 'bottom'], description: 'Without a product: tops (T-shirts, sweaters) or bottoms (pants). Default top.' },
        size: { type: 'string', description: 'One size they asked about ("M", "32").' },
        chest: { type: 'number', description: 'A chest measurement to look up (tops), in inches or cm.' },
        bust: { type: 'number', description: "A bust measurement to look up (women's tops), in inches or cm." },
        waist: { type: 'number', description: 'A waist measurement to look up (pants; women\'s: the natural waist), in inches or cm.' },
        hips: { type: 'number', description: 'Hip measurement, if given.' },
        units: { type: 'string', enum: ['imperial', 'metric'], description: 'imperial = inches (default), metric = cm.' },
      },
      additionalProperties: false,
    },
    annotations: { title: 'Size chart', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    icons: ICONS,
    _meta: toolMeta('Reading the size chart', 'Size chart ready'),
  },
  {
    name: 'find_clothes',
    title: 'Browse clothes',
    description:
      `Search FitRoom's catalogues of clothes it can size: ${CATALOGUE_BRANDS}. UNIQLO's is men's T-shirts, ` +
      "sweaters and pants; the others are men's and women's T-shirts, tanks, sweaters, shirts, dresses, pants, shorts " +
      'and skirts. Gives names, prices, colours and product photos, and the ID to pass to recommend_size or try_on. ' +
      'Use when someone wants pieces to choose from ("a black crew neck under $30", "women\'s linen shorts", "Old ' +
      'Navy dresses", "basics for fall"). Pass brand and gender when the shopper says them; otherwise the results mix ' +
      'brands. For a brand not listed here, size its piece from the product link with recommend_size. FitRoom has no ' +
      "jackets, coats, hoodies or kids' items: for those, say FitRoom can't help rather than guessing a size.",
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Free text, e.g. "black crew neck", "cashmere", "linen shorts".' },
        kind: { type: 'string', enum: KINDS, description: 'top = any top but a dress; bottom = pants, shorts or skirts.' },
        brand: { type: 'string', description: `One brand: ${CATALOGUE_BRANDS}. Omit to search them all.` },
        gender: { type: 'string', enum: ['men', 'women'], description: "Men's or women's pieces (unisex ones come with either). Omit for both." },
        color: { type: 'string', description: 'Colour name, e.g. "navy".' },
        maxPrice: { type: 'number', description: 'Highest price in USD.' },
        limit: { type: 'number', description: 'How many results (1-12, default 8).' },
      },
      additionalProperties: false,
    },
    annotations: { title: 'Browse clothes', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    icons: ICONS,
    _meta: toolMeta('Looking through the catalogues', 'Here are some options'),
  },
  {
    name: 'try_on',
    title: 'Try it on me',
    description:
      "Puts clothes (UNIQLO, or a product link FitRoom reads) on the user's own full-body photo: their photo, re-dressed " +
      'in a top and/or bottoms (pants, shorts, a skirt), or in a dress on its own, keeping ' +
      'their face, body, pose and background. Only for photos of the user themselves: never other people, never ' +
      'children. Needs a photo attached in the chat. Takes about 10-20 seconds; free photos are limited per person per ' +
      "month. The photo shows the clothes as photographed, not in the user's size, so give the size from recommend_size.",
    inputSchema: {
      type: 'object',
      properties: {
        photo: {
          type: 'object',
          description: 'The full-body photo of the user that they attached.',
          properties: {
            download_url: { type: 'string' },
            file_id: { type: 'string' },
            mime_type: { type: 'string' },
            file_name: { type: 'string' },
          },
          required: ['download_url'],
        },
        top: garmentSchema('top (tee, tank, sweater or shirt) or dress'),
        bottom: garmentSchema('bottoms (pants, shorts or a skirt; none with a dress)'),
      },
      required: ['photo'],
      additionalProperties: false,
    },
    annotations: { title: 'Try it on me', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    icons: ICONS,
    _meta: toolMeta('Dressing your photo', 'Photo ready', { 'openai/fileParams': ['photo'] }),
  },
  {
    name: 'report_fit',
    title: 'Tell FitRoom how it fit',
    description:
      'Records how an item the user bought fits them ("the M was tight in the chest", "the 30 waist was perfect"), ' +
      'so recommend_size can tell later shoppers what buyers of that size found. Only when the user says it about an ' +
      'item they own; never guess or ask leading questions. Anonymous: no measurements are kept, one report per person ' +
      'per item.',
    inputSchema: {
      type: 'object',
      properties: {
        product: { type: 'string', description: 'Product link, or UNIQLO product ID or catalog name.' },
        size: { type: 'string', description: 'The size they bought ("M", "30").' },
        fit: { type: 'string', enum: [...VERDICTS], description: 'too_small, just_right or too_big.' },
        where: { type: 'string', enum: [...WHERE], description: 'Where it was off, if they said. Default overall.' },
      },
      required: ['product', 'size', 'fit'],
      additionalProperties: false,
    },
    annotations: { title: 'Tell FitRoom how it fit', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    icons: ICONS,
    _meta: {
      securitySchemes: [{ type: 'noauth' }],
      'openai/toolInvocation/invoking': 'Noting how it fit',
      'openai/toolInvocation/invoked': 'Noted',
    },
  },
];

export interface ServerContext {
  ip: string;
  account?: PluginAccount;
  env?: Record<string, string | undefined>;
  store?: Store;
  deps?: TryOnDeps;
}

function result(text: string, structured: Record<string, unknown>, meta?: Record<string, unknown>, isError = false): CallToolResult {
  return { content: [{ type: 'text', text }], structuredContent: structured, ...(meta ? { _meta: meta } : {}), ...(isError ? { isError } : {}) };
}

function failure(kind: string, message: string): CallToolResult {
  return result(message, { kind, status: 'error', message }, undefined, true);
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function kindWord(item: CatalogItem): string {
  if (isOnePiece(item)) return 'a dress';
  if (item.shape === 'skirt') return 'a skirt';
  if (item.shape === 'shorts') return 'shorts';
  return item.slot === 'top' ? 'a top' : 'pants';
}

function priceText(p: ProductCard): string {
  return p.salePrice != null && p.salePrice < p.price ? `$${p.salePrice.toFixed(2)} (was $${p.price.toFixed(2)})` : `$${p.price.toFixed(2)}`;
}

async function shownReports(store: Store, productId: string, sizes: string[]): Promise<Record<string, SizeReports>> {
  try {
    const all = await readReports(store, productId);
    return Object.fromEntries(sizes.filter((s) => (all[s]?.total ?? 0) >= MIN_REPORTS).map((s) => [s, all[s]]));
  } catch (err: unknown) {
    console.error('[mcp] fit reports read failed', err instanceof Error ? err.message : err);
    return {};
  }
}

async function recommendSize(args: Record<string, unknown>, ctx: ServerContext, store: Store): Promise<CallToolResult> {
  const product = await resolveProduct(str(args.product) ?? '');
  if (!product.ok) return failure('size', product.message);
  const item = product.item;
  const { color, matched } = resolveColor(item, str(args.color) ?? colorFromLink(str(args.product)));
  const body = parseBody(args as BodyInput, item);
  if (!body.ok) return failure('size', body.message);
  const askedRaw = str(args.size);
  const asked = askedRaw ? matchSize(item, askedRaw) : null;
  const advice = adviseSize(item, body, asked);
  const card = productCard(item, color.code);
  const status = tryOnStatus(ctx.env ?? process.env);
  const reports = advice.size ? await shownReports(store, item.id, advice.cardSizes) : {};
  const reportText = advice.size ? reportLine(reports[advice.size]) : null;

  const lines = [`${item.name} (${card.color.name}, ${priceText(card)}): ${advice.text}`];
  if (advice.summary) lines.push(`${advice.summary}.`);
  if (advice.askedLabel && advice.askedSummary) lines.push(`In the ${advice.askedLabel} they asked about: ${advice.askedSummary.charAt(0).toLowerCase()}${advice.askedSummary.slice(1)}.`);
  if (reportText) lines.push(reportText);
  if (askedRaw && !asked) lines.push(`"${askedRaw}" isn't one of its sizes (${card.sizes.map(formatSize).join(', ')}).`);
  if (!matched) lines.push(`No colour "${str(args.color)}"; showing ${card.color.name}.`);
  if (advice.card) lines.push(...cardLines(advice.card));
  if (!advice.card && advice.size && advice.estimated.length) lines.push(`Estimated from height and weight: ${advice.estimated.join(', ')}.`);
  if (!body.sizingSaid && body.sizing === 'women' && advice.size && advice.estimated.length) {
    lines.push("Sized as women's (a women's piece), with estimates from women's body proportions; if the shopper wants men's sizing, pass sizing \"men\".");
  }
  lines.push(`Buy at ${card.brand}: ${card.url}${advice.sizeLabel ? ` (choose ${advice.sizeLabel})` : ''}`);

  return result(lines.join('\n'), {
    kind: 'size',
    product: card,
    size: advice.size,
    sizeLabel: advice.sizeLabel,
    asked: advice.asked,
    askedLabel: advice.askedLabel,
    askedSummary: advice.askedSummary,
    pick: advice.pick,
    text: advice.text,
    summary: advice.summary,
    compare: advice.compare,
    borderline: advice.borderline,
    card: advice.card,
    estimated: advice.estimated,
    units: advice.units,
    sizing: advice.sizing,
    buyUrl: card.url,
    reports,
    reportText,
    reportsOn: toolsFor(ctx).some((t) => t.name === 'report_fit'),
    tryOn: status.on ? { available: true } : { available: false, message: status.message },
  });
}

function boughtSize(item: Parameters<typeof matchSize>[0], raw: unknown): string | null {
  const fromChart = matchSize(item, raw);
  if (fromChart) return fromChart;
  if (typeof raw !== 'string') return null;
  const want = raw.trim().toLowerCase().replace(/["”\s]|inch(es)?$/g, '');
  const sizes = Array.isArray(item.sizes) ? item.sizes : chartSizes(item);
  return sizes.find((s) => s.toLowerCase() === raw.trim().toLowerCase() || shortSize(s).toLowerCase() === want) ?? null;
}

const VERDICT_TEXT: Record<Verdict, string> = { too_small: 'runs small', just_right: 'fits', too_big: 'runs big' };

async function reportFit(args: Record<string, unknown>, store: Store, user: string): Promise<CallToolResult> {
  const product = await resolveProduct(str(args.product) ?? '');
  if (!product.ok) return failure('message', product.message);
  const item = product.item;
  const size = boughtSize(item, args.size);
  const sizes = Array.isArray(item.sizes) ? item.sizes : [];
  if (!size) return failure('message', `Which size did they buy? The ${item.name} comes in ${sizes.map(formatSize).join(', ')}.`);
  if (!(VERDICTS as readonly unknown[]).includes(args.fit)) return failure('message', 'Say whether it was too small, just right or too big.');
  const verdict = args.fit as Verdict;
  const where = (WHERE as readonly unknown[]).includes(args.where) ? (args.where as Where) : null;
  let added: boolean;
  try {
    added = await addReport(store, user, item.id, size, verdict, where);
  } catch (err: unknown) {
    console.error('[mcp] fit report failed', err instanceof Error ? err.message : err);
    return failure('message', "FitRoom couldn't save that right now. Try again later.");
  }
  const label = formatSize(size);
  if (!added) {
    const message = `This person already told FitRoom how the ${item.name} fits; one report per item counts. Thanks.`;
    return result(message, { kind: 'message', status: 'duplicate', message, productId: item.id });
  }
  const tallies = await readReports(store, item.id).catch(() => ({}) as Record<string, SizeReports>);
  const line = reportLine(tallies[size]);
  const off = where && verdict !== 'just_right' ? ` (${where})` : '';
  const message = [
    `Thanks: noted that the ${item.name} in ${label} ${VERDICT_TEXT[verdict]}${off}.`,
    line ?? `FitRoom shows these to other shoppers once a size has ${MIN_REPORTS} reports.`,
  ].join(' ');
  return result(message, { kind: 'message', status: 'ok', message, productId: item.id });
}

function measureCm(raw: unknown, key: 'chestCm' | 'waistCm' | 'hipsCm', units: Units): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  const cm = fromDisplay(key, raw, units);
  const [min, max] = LIMITS[key];
  return cm >= min && cm <= max ? cm : undefined;
}

async function sizeChart(args: Record<string, unknown>, store: Store): Promise<CallToolResult> {
  const units: Units = args.units === 'metric' ? 'metric' : 'imperial';
  const measure = {
    chestCm: measureCm(args.chest ?? args.bust, 'chestCm', units),
    waistCm: measureCm(args.waist, 'waistCm', units),
    hipsCm: measureCm(args.hips, 'hipsCm', units),
  };
  const productText = str(args.product);
  const lines: string[] = [];
  const charts: { title: string; chart: NonNullable<ReturnType<typeof sizeChartFor>> }[] = [];
  let card: ProductCard | null = null;
  let fitLabel: string | null = null;
  let reportTexts: string[] = [];
  let brand = 'UNIQLO';

  if (productText) {
    const product = await resolveProduct(productText);
    if (!product.ok) return failure('chart', product.message);
    const item = product.item;
    const { color } = resolveColor(item, colorFromLink(productText));
    card = productCard(item, color.code);
    brand = brandName(item);
    const chart = sizeChartFor(item, units, measure);
    if (!chart) return failure('chart', `${item.name}: ${brand}'s page gives no size chart FitRoom can read, so it can't say how it's sized. Check the size guide on the product page: ${card.url}`);
    charts.push({ title: item.name, chart });
    fitLabel = item.brand ? null : `UNIQLO calls it a ${item.fit} fit`;
    const tallies = await shownReports(store, item.id, chartSizes(item));
    reportTexts = Object.values(tallies)
      .map((r) => reportLine(r))
      .filter((t): t is string => Boolean(t));
  } else {
    const slot = args.kind === 'bottom' ? 'bottom' : 'top';
    for (const letters of slot === 'top' ? [true] : [true, false]) {
      const item = generalChartItem(catalogItems(), slot, letters);
      const chart = item && sizeChartFor(item, units, measure);
      if (item && chart) charts.push({ title: item.name, chart });
    }
    if (charts.length === 0) return failure('chart', 'FitRoom has no size charts for that yet.');
    lines.push(`Most of UNIQLO's men's ${slot === 'top' ? 'T-shirts and sweaters' : 'pants'} share these body ranges; individual items vary, so name one for its exact chart.`);
  }

  const askedSize = str(args.size);
  for (const { title, chart } of charts) {
    lines.push(`${title}: ${brand}'s size chart (body = who each size is made for; garment = the item itself, measured all the way round):`);
    const rows = askedSize ? chart.rows.filter((r) => r.label.toLowerCase().replace('"', '') === askedSize.toLowerCase().replace(/["\s]|inch(es)?$/g, '') || r.size.toLowerCase() === askedSize.toLowerCase()) : [];
    lines.push(...chartLines(rows.length ? { ...chart, rows } : chart));
    if (chart.cut) lines.push(`How it runs: ${fitLabel ? `${fitLabel}; ` : ''}${chart.cut.roomText}, which reads as a ${chart.cut.ease} cut.`);
    else if (fitLabel) lines.push(`${fitLabel}.`);
    if (chart.match) lines.push(chart.match.text);
  }
  lines.push(...reportTexts);
  lines.push("For the size a person should buy and how it fits them (room, where the hem lands), use recommend_size with their height and weight.");
  if (card) lines.push(`${brand} page: ${card.url}`);

  return result(lines.join('\n'), {
    kind: 'chart',
    product: card,
    fitLabel,
    general: !productText,
    charts: charts.map(({ title, chart }) => ({ title, ...chart })),
    askedSize: askedSize ?? null,
    reportTexts,
    note: productText ? null : lines[0],
  });
}

function findClothes(args: Record<string, unknown>): CallToolResult {
  const kind = KINDS.includes(args.kind as Kind) ? (args.kind as Kind) : undefined;
  const gender = args.gender === 'men' || args.gender === 'women' ? (args.gender as Gender) : undefined;
  const maxPrice = typeof args.maxPrice === 'number' && Number.isFinite(args.maxPrice) ? args.maxPrice : undefined;
  const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? args.limit : undefined;
  const query = str(args.query);
  const notCovered = query ? browseNotCovered(query) : null;
  if (notCovered) return result(notCovered, { kind: 'catalog', items: [], status: 'not_covered', message: notCovered });
  const found = searchCatalog({ query, kind, color: str(args.color), maxPrice, limit, brand: str(args.brand), gender });
  if (found.noCatalogue) {
    const message = noCatalogueMessage(found.noCatalogue);
    return result(message, { kind: 'catalog', items: [], status: 'no_catalogue', message, brand: found.brand, gender: found.gender });
  }
  const items = found.hits.map(({ item, colorCode }) => ({
    ...productCard(item, colorCode),
    gender: itemGender(item),
    colors: item.colors.map((c) => ({ code: c.code, name: colorLabel(item, c.code), hex: c.hex })),
  }));
  if (items.length === 0) {
    const where = found.brand ? `FitRoom's ${found.brand} catalogue` : `FitRoom's catalogues (${CATALOGUE_BRANDS})`;
    const message = `Nothing in ${where} matched${found.gender ? ` in ${found.gender}'s` : ''}. ${COVERAGE}; try a broader search or paste a product link, and don't guess a size for anything else.`;
    return result(message, { kind: 'catalog', items: [], message, brand: found.brand, gender: found.gender });
  }
  const genderText = { men: "men's", women: "women's", unisex: 'unisex' } as const;
  const text = items
    .map(
      (p) =>
        `${p.id} ${p.brand} ${p.name} (${genderText[p.gender]} ${p.shape}), ${priceText(p)}, ${p.colors.length} colour${p.colors.length === 1 ? '' : 's'} (${p.colors.slice(0, 6).map((c) => c.name).join(', ')}${p.colors.length > 6 ? ', …' : ''}), ${p.fit} fit`,
    )
    .join('\n');
  return result(text, { kind: 'catalog', items, brand: found.brand, gender: found.gender });
}

const inFlightTryOns = new Set<string>();

interface Ticket {
  remaining: number | null;
  resetsAt: string | null;
  textFor: (n: number | null) => string | null;
  release: () => Promise<void>;
}

async function tryOn(args: Record<string, unknown>, ctx: ServerContext, user: string, store: Store): Promise<CallToolResult> {
  const env = ctx.env ?? process.env;
  const deps = ctx.deps ?? defaultDeps;
  const status = tryOnStatus(env);
  const tryOnFailure = (state: string, message: string, extra: Record<string, unknown> = {}) =>
    result(message, { kind: 'tryon', status: state, message, items: [], ...extra }, undefined, true);
  if (!status.on) return tryOnFailure('unavailable', status.message);
  if (paid(ctx.account) && !ctx.account.user) return linkAccountResult(ctx.account.origin);

  const garments: Garment[] = [];
  for (const slot of ['top', 'bottom'] as const) {
    const g = args[slot];
    if (!g || typeof g !== 'object') continue;
    const product = await resolveProduct(str((g as Record<string, unknown>).product) ?? '');
    if (!product.ok) return tryOnFailure('error', product.message);
    if (product.item.slot !== slot) {
      return tryOnFailure('error', `${product.item.name} is ${kindWord(product.item)}; pass it as "${product.item.slot}".`);
    }
    const asked = str((g as Record<string, unknown>).color) ?? colorFromLink(str((g as Record<string, unknown>).product));
    garments.push({ item: product.item, colorCode: resolveColor(product.item, asked).color.code });
  }
  if (garments.length === 0) return tryOnFailure('error', 'Say which top, dress or bottoms to try on.');
  const dress = garments.find((g) => isOnePiece(g.item));
  if (dress && garments.length > 1) {
    return tryOnFailure('error', `${dress.item.name} is a dress: it's the whole outfit, so it goes on alone. Try it on without bottoms, or pick a top to wear with them.`);
  }

  if (inFlightTryOns.has(user)) return tryOnFailure('busy', 'Your last try-on is still developing. Wait for it to finish.');
  inFlightTryOns.add(user);
  try {
    const limits = limitsFromEnv(env);
    let ticket: Ticket;
    if (paid(ctx.account)) {
      const day = await reserveDaily(store, limits, deps.now());
      if (!day.ok) {
        const message =
          day.reason === 'everyone' ? "FitRoom has made all of today's try-on photos. Try again tomorrow; size advice still works." : "Try-on photos can't start right now. Try again in a minute.";
        return tryOnFailure('unavailable', message);
      }
      const charge = await chargeTryOn(ctx.account);
      if (!charge.ok) {
        await day.release();
        return charge.result;
      }
      ticket = {
        remaining: charge.view.user?.left ?? null,
        resetsAt: null,
        textFor: (n) => (n === null ? null : leftText({ ...charge.view, user: charge.view.user ? { ...charge.view.user, left: n } : null })),
        release: async () => {
          await Promise.all([charge.release(), day.release()]);
        },
      };
    } else {
      const reservation = await reserve(store, user, limits, deps.now());
      if (!reservation.ok) {
        const when = new Date(reservation.resetsAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
        const message =
          reservation.reason === 'user'
            ? `You've used your ${limits.perMonth} free try-on photos this month. They come back on ${when}. Size advice is unlimited.`
            : reservation.reason === 'everyone'
              ? "FitRoom has made all of today's free try-on photos. Try again tomorrow; size advice still works."
              : "Try-on photos can't start right now. Try again in a minute.";
        return tryOnFailure(reservation.reason === 'user' ? 'limit' : 'unavailable', message, { remaining: reservation.remaining, resetsAt: reservation.resetsAt });
      }
      ticket = {
        remaining: reservation.remaining,
        resetsAt: reservation.resetsAt,
        textFor: (n) => (n === null ? null : `${n} free try-on photo${n === 1 ? '' : 's'} left this month.`),
        release: reservation.release,
      };
    }
    const afterRelease = () => {
      const n = ticket.remaining === null ? null : ticket.remaining + 1;
      return { remaining: n, remainingText: ticket.textFor(n), resetsAt: ticket.resetsAt };
    };

    const deadline = deps.now() + TRY_ON_BUDGET_MS;
    const photo = await fetchShopperPhoto(args.photo, deps);
    if (!photo.ok) {
      await ticket.release();
      return tryOnFailure('photo', photo.message, afterRelease());
    }
    const outcome = await tryOnOutfit(photo.dataUrl, garments, status.key, deps, deadline);
    if (!outcome.ok) {
      await ticket.release();
      return tryOnFailure(outcome.kind === 'photo' ? 'photo' : outcome.kind, outcome.message, afterRelease());
    }
    const items = outcome.done.map((g) => productCard(g.item, g.colorCode));
    const names = outcome.done.map((g: Garment) => `${g.item.name} in ${colorLabel(g.item, g.colorCode)}`);
    const note = outcome.failed ? `The ${outcome.failed.garment.item.name} didn't go on: ${outcome.failed.failure.message}` : null;
    const text = [
      `The photo of you in the ${names.join(' and ')} is in the card above.`,
      'It shows the clothes as photographed, not in your size; recommend_size gives the size and how it fits.',
      note,
      ticket.textFor(ticket.remaining),
    ]
      .filter(Boolean)
      .join(' ');
    return result(
      text,
      {
        kind: 'tryon',
        status: outcome.failed ? 'partial' : 'ok',
        message: note,
        items,
        remaining: ticket.remaining,
        remainingText: ticket.textFor(ticket.remaining),
        resetsAt: ticket.resetsAt,
      },
      { [PHOTO_META_KEY]: outcome.image },
    );
  } finally {
    inFlightTryOns.delete(user);
  }
}

function widgetResourceMeta(): Record<string, unknown> {
  const resourceDomains = ['https://image.uniqlo.com', ...BRAND_IMAGE_ORIGINS, 'https://fonts.googleapis.com', 'https://fonts.gstatic.com'];
  return {
    ui: { csp: { resourceDomains, connectDomains: [] }, prefersBorder: true },
    'openai/widgetDescription': 'FitRoom: the size to buy, how it fits in numbers, and try-on photos, for UNIQLO and the brands FitRoom reads.',
    'openai/widgetPrefersBorder': true,
    'openai/widgetCSP': { resource_domains: resourceDomains, connect_domains: [] },
  };
}

export function outcomeOf(res: CallToolResult): string {
  const sc = (res.structuredContent ?? {}) as Record<string, unknown>;
  if (typeof sc.status === 'string' && sc.status !== 'error') return sc.status;
  if (res.isError) return 'error';
  if (sc.kind === 'size') return sc.size == null ? 'no_chart' : sc.borderline ? 'borderline' : 'ok';
  if (sc.kind === 'catalog') return Array.isArray(sc.items) && sc.items.length ? 'ok' : 'empty';
  if (sc.kind === 'chart') return sc.general ? 'general' : 'ok';
  return 'ok';
}

function productOf(res: CallToolResult): { product?: string } {
  const sc = (res.structuredContent ?? {}) as { product?: { id?: unknown }; items?: { id?: unknown }[]; productId?: unknown; kind?: unknown };
  const id = sc.product?.id ?? sc.productId ?? (sc.kind === 'tryon' ? sc.items?.[0]?.id : undefined);
  return typeof id === 'string' ? { product: id } : {};
}

export function toolsFor(ctx: Pick<ServerContext, 'env' | 'store'>): Tool[] {
  const env = ctx.env ?? process.env;
  const sharedStore = Boolean(ctx.store) || storeFromEnv(env).kind === 'upstash';
  return TOOLS.filter((t) => (t.name === 'try_on' ? tryOnStatus(env).on : t.name === 'report_fit' ? sharedStore : true));
}

export function createServer(ctx: ServerContext): Server {
  const server = new Server(
    { name: SERVER_NAME, version: SERVER_VERSION, title: 'FitRoom', icons: ICONS },
    { capabilities: { tools: {}, resources: {} }, instructions: instructionsFor(toolsFor(ctx)) },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: withAccounts(toolsFor(ctx), ctx.account) }));

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [{ uri: WIDGET_URI, name: 'FitRoom fitting room', mimeType: WIDGET_MIME, _meta: widgetResourceMeta() }],
  }));
  server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({ resourceTemplates: [] }));
  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri !== WIDGET_URI) throw new Error(`Unknown resource ${request.params.uri}`);
    return { contents: [{ uri: WIDGET_URI, mimeType: WIDGET_MIME, text: widgetHtml(), _meta: widgetResourceMeta() }] };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
    const args = (request.params.arguments ?? {}) as Record<string, unknown>;
    const linked = paid(ctx.account) ? ctx.account.user : null;
    const user = linked
      ? `acct:${createHash('sha256').update(`fitroom-acct:${linked.sub}`).digest('base64url').slice(0, 22)}`
      : userKey(request.params._meta as Record<string, unknown> | undefined, ctx.ip);
    const store = ctx.store ?? storeFromEnv(ctx.env ?? process.env);
    const tool = request.params.name;
    const started = Date.now();
    let res: CallToolResult;
    try {
      const own = paid(ctx.account) ? await callAccountTool(tool, ctx.account) : null;
      if (own) res = own;
      else switch (tool) {
        case 'recommend_size':
          res = await recommendSize(args, ctx, store);
          break;
        case 'find_clothes':
          res = findClothes(args);
          break;
        case 'size_chart':
          res = await sizeChart(args, store);
          break;
        case 'try_on':
          res = await tryOn(args, ctx, user, store);
          break;
        case 'report_fit':
          res = toolsFor(ctx).some((t) => t.name === 'report_fit')
            ? await reportFit(args, store, user)
            : failure('message', "FitRoom can't record fit reports on this deployment yet.");
          break;
        default:
          return failure('message', `Unknown tool ${tool}.`);
      }
    } catch (err: unknown) {
      console.error('[mcp] tool crashed', tool, err instanceof Error ? err.stack ?? err.message : err);
      res = failure('message', 'Something went wrong on FitRoom. Try again.');
    }
    const event = { tool, outcome: outcomeOf(res), ms: Date.now() - started, ...productOf(res) };
    await recordCall(store, user, event, Date.now(), (ctx.env ?? process.env).MCP_EVENT_LOGS !== '0');
    return res;
  });

  return server;
}

