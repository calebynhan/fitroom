import type { Ease, Length, SizeDelta } from '../look';
import { ESTIMATE_SD as SD_BY_SIZING, type SizingBody, type SlotPrefs } from './profile';
import type { CatalogItem, SizeSpec } from './catalogItem';

export function chartSizes(item: CatalogItem): string[] {
  if (!Array.isArray(item.sizes)) return [];
  return item.sizeChart ? item.sizes.filter((s) => item.sizeChart?.[s]) : [];
}

export const WAIST_MIN_ROOM_CM = 6;
export const TOP_TAPER_CM: Record<CatalogItem['fit'], number> = { slim: 8, regular: 4, relaxed: 0 };

export function topWaistRoomCm(item: CatalogItem, spec: SizeSpec, body: SizingBody): number | null {
  const chest = spec.garment?.chestCm;
  if (item.slot !== 'top' || item.shape === 'dress' || typeof chest !== 'number') return null;
  return chest - (TOP_TAPER_CM[item.fit] ?? TOP_TAPER_CM.regular) - body.waistCm;
}

const KNITS = new Set<CatalogItem['fabric']>(['jersey', 'rib_knit', 'cashmere']);
type Girth = 'chestCm' | 'waistCm' | 'hipsCm';
export const GARMENT_GIVE: Record<'stretch' | 'knit', Record<Girth, number>> = {
  stretch: { chestCm: 0.2, waistCm: 0.2, hipsCm: 0.12 },
  knit: { chestCm: 0.12, waistCm: 0.1, hipsCm: 0.08 },
};
export const WOVEN_MIN_ROOM_CM: Record<Girth, number> = { chestCm: 6, waistCm: 1, hipsCm: 4 };

export function garmentOnly(spec: SizeSpec): boolean {
  return !spec.body && spec.chestCm === undefined && spec.waistCm === undefined && spec.hipsCm === undefined && !!spec.garment;
}

const LETTERS = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL'];
export const LETTER_BODY_CM: Record<'women' | 'men', Partial<Record<Girth, number[]>>> = {
  women: {
    chestCm: [79.4, 84.5, 89.5, 94.6, 102.2, 112.4, 117.5],
    waistCm: [62.2, 67.3, 72.4, 77.5, 85.1, 95.3, 100.3],
    hipsCm: [87, 92.1, 97.2, 102.2, 109.9, 120, 125.1],
  },
  men: {
    chestCm: [83.8, 88.9, 94, 101.6, 111.8, 121.9, 132.1],
    waistCm: [66, 71.1, 78.7, 86.4, 96.5, 106.7, 116.8],
  },
};
export const MAX_LABEL_STRETCH = 0.3;

export function labelFitsUpTo(item: CatalogItem, size: string, key: Girth): number | undefined {
  const at = Math.max(-1, ...size.toUpperCase().split(/[\s/-]+/).map((part) => LETTERS.indexOf(part)));
  if (at < 0) return undefined;
  return LETTER_BODY_CM[item.gender === 'women' ? 'women' : 'men'][key]?.[at];
}

export function garmentFitsUpTo(item: CatalogItem, spec: SizeSpec, key: Girth): number | undefined {
  const g = spec.garment?.[key];
  if (typeof g !== 'number') return undefined;
  const give = spec.stretches ? GARMENT_GIVE.stretch[key] : KNITS.has(item.fabric) ? GARMENT_GIVE.knit[key] : null;
  if (give === null) return g - WOVEN_MIN_ROOM_CM[key];
  const size = Object.entries(item.sizeChart ?? {}).find(([, v]) => v === spec)?.[0];
  const label = size ? labelFitsUpTo(item, size, key) : undefined;
  return Math.max(g * (1 + give), Math.min(label ?? 0, g * (1 + MAX_LABEL_STRETCH)));
}

export function overCm(item: CatalogItem, spec: SizeSpec, body: SizingBody): number | null {
  const typed = (k: 'waistCm' | 'hipsCm') => body.measured?.[k] !== false;
  const byGarment = garmentOnly(spec);
  const max = (k: Girth) => spec[k] ?? (byGarment ? garmentFitsUpTo(item, spec, k) : undefined);
  const pairs: [number | undefined, number][] = [];
  if (item.slot === 'top') {
    pairs.push([max('chestCm'), body.chestCm]);
    if (typed('waistCm') && !byGarment) {
      const room = topWaistRoomCm(item, spec, body);
      if (room !== null) pairs.push([room, WAIST_MIN_ROOM_CM]);
      else pairs.push([spec.waistCm, body.waistCm]);
    }
    if (item.shape === 'dress' && (typed('hipsCm') || byGarment)) pairs.push([max('hipsCm'), body.hipsCm]);
  } else {
    pairs.push([max('waistCm'), body.waistCm]);
    if (typed('hipsCm') || byGarment) pairs.push([max('hipsCm'), body.hipsCm]);
  }
  const known = pairs.filter((p): p is [number, number] => typeof p[0] === 'number');
  if (known.length === 0) return null;
  return Math.max(...known.map(([max, mine]) => mine - max));
}

export interface Recommendation {
  size: string;
  fits: boolean;
}

export function recommend(item: CatalogItem, body: SizingBody): Recommendation | null {
  let largest: string | null = null;
  for (const size of chartSizes(item)) {
    const over = overCm(item, item.sizeChart![size], body);
    if (over === null) continue;
    if (over <= 0) return { size, fits: true };
    largest = size;
  }
  return largest ? { size: largest, fits: false } : null;
}

export function recommendSize(item: CatalogItem, body: SizingBody): string | null {
  return recommend(item, body)?.size ?? null;
}

const TOP_EASE: [number, Ease][] = [
  [8, 'close'],
  [16, 'regular'],
  [25, 'relaxed'],
];
const BOTTOM_EASE: [number, Ease][] = [
  [6, 'close'],
  [14, 'regular'],
  [24, 'relaxed'],
];

function classify(diff: number, table: [number, Ease][]): Ease {
  return table.find(([limit]) => diff < limit)?.[1] ?? 'oversized';
}

export function easeOfRoom(slot: CatalogItem['slot'], roomCm: number): Ease {
  return classify(roomCm, slot === 'top' ? TOP_EASE : BOTTOM_EASE);
}

const BY_STEP: Ease[] = ['close', 'regular', 'relaxed', 'oversized'];

const TIGHT_OVER_CM = 4;

export function easeFor(item: CatalogItem, size: string, body: SizingBody): Ease | undefined {
  const spec = item.sizeChart?.[size];
  const over = spec ? overCm(item, spec, body) : null;
  if (over !== null && over > TIGHT_OVER_CM) return 'close';
  const g = spec?.garment;
  if (item.slot === 'top' && g?.chestCm) return classify(g.chestCm - body.chestCm, TOP_EASE);
  if (item.slot === 'bottom' && g?.hipsCm) return classify(g.hipsCm - body.hipsCm, BOTTOM_EASE);
  const sizes = chartSizes(item);
  const rec = recommendSize(item, body);
  if (!rec || !sizes.includes(size)) return undefined;
  const step = sizes.indexOf(size) - sizes.indexOf(rec);
  return BY_STEP[Math.min(3, Math.max(0, step + 1))];
}

const TOP_LENGTH_PER_HEIGHT = 0.39;
const PANTS_INSEAM_ALLOWANCE_CM = 4;

export const KNEE_PER_HEIGHT = 0.285;
export const MID_CALF_PER_HEIGHT = 0.17;
export const ANKLE_PER_HEIGHT = 0.045;
export const WAIST_PER_HEIGHT = 0.615;
export const NECK_PER_HEIGHT = 0.83;

export const LENGTH_GRADE_CM = 1.25;

const NAMED_LENGTH_CM: Record<'skirt' | 'dress', Record<'mini' | 'midi' | 'maxi', [number, number]>> = {
  skirt: { mini: [0, 50], midi: [55, 95], maxi: [80, Infinity] },
  dress: { mini: [0, 95], midi: [95, 130], maxi: [120, Infinity] },
};

export function lengthMatchesName(item: Pick<CatalogItem, 'name' | 'shape'>, cm: number): boolean {
  if (item.shape !== 'skirt' && item.shape !== 'dress') return true;
  const named = (['mini', 'midi', 'maxi'] as const).filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(item.name));
  if (named.length !== 1) return true;
  const [lo, hi] = NAMED_LENGTH_CM[item.shape][named[0]];
  return cm >= lo && cm <= hi;
}

export function hemLengthCm(item: CatalogItem, size: string): { cm: number; graded: boolean } | null {
  const found = chartLengthCm(item, size);
  return found && lengthMatchesName(item, found.cm) ? found : null;
}

function chartLengthCm(item: CatalogItem, size: string): { cm: number; graded: boolean } | null {
  const own = (s: string) => {
    const spec = item.sizeChart?.[s];
    return item.shape === 'shorts' ? (spec?.garment?.inseamCm ?? spec?.inseamCm) : (spec?.garment?.lengthCm ?? spec?.lengthCm);
  };
  const mine = own(size);
  if (mine) return { cm: mine, graded: false };
  const sizes = chartSizes(item);
  const at = sizes.indexOf(size);
  if (at < 0) return null;
  const known = sizes.map((s, i) => [i, own(s)] as const).filter((k): k is readonly [number, number] => typeof k[1] === 'number');
  if (known.length === 0) return null;
  const [i, cm] = known.reduce((best, k) => (Math.abs(k[0] - at) < Math.abs(best[0] - at) ? k : best));
  return { cm: item.shape === 'shorts' ? cm : cm + (at - i) * LENGTH_GRADE_CM, graded: true };
}

export function hemHeightCm(item: CatalogItem, size: string, body: SizingBody): number | null {
  const length = hemLengthCm(item, size)?.cm;
  if (!length) return null;
  if (item.shape === 'shorts') return body.inseamCm - length;
  if (item.shape === 'skirt') return WAIST_PER_HEIGHT * body.heightCm - length;
  if (item.shape === 'dress') return NECK_PER_HEIGHT * body.heightCm - length;
  return null;
}

export function hemline(item: CatalogItem, size: string, body: SizingBody): string | null {
  const hem = hemHeightCm(item, size, body);
  if (hem === null) return null;
  const h = body.heightCm;
  const fromKnee = hem - KNEE_PER_HEIGHT * h;
  if (fromKnee > 25) return 'upper thigh';
  if (fromKnee > 12) return 'mid-thigh';
  if (fromKnee > 4) return 'above the knee';
  if (fromKnee >= -4) return 'at the knee';
  if (hem > MID_CALF_PER_HEIGHT * h + 5) return 'below the knee';
  if (hem >= MID_CALF_PER_HEIGHT * h - 5) return 'mid-calf';
  if (hem > ANKLE_PER_HEIGHT * h + 3) return 'above the ankle';
  return hem > 0 ? 'at the ankle' : 'to the floor';
}

export function lengthFor(item: CatalogItem, size: string, body: SizingBody): Length | undefined {
  const spec = item.sizeChart?.[size];
  if (!spec || item.shape === 'dress' || item.shape === 'skirt' || item.shape === 'shorts') return undefined;
  if (item.slot === 'top') {
    const length = spec.garment?.lengthCm ?? spec.lengthCm;
    if (!length) return undefined;
    const d = length - TOP_LENGTH_PER_HEIGHT * body.heightCm;
    return d < -5 ? 'cropped' : d > 5 ? 'long' : 'regular';
  }
  const inseam = spec.garment?.inseamCm ?? spec.inseamCm;
  if (!inseam) return undefined;
  const d = inseam - (body.inseamCm - PANTS_INSEAM_ALLOWANCE_CM);
  if (d <= -10) return 'cropped';
  if (d <= -4) return 'ankle';
  return d <= 5 ? 'full' : 'long';
}

export function formatSize(size: string): string {
  const inch = size.match(/^(\d+(?:\.\d+)?)\s*inch$/i);
  return inch ? `${inch[1]}"` : size;
}

export function shortSize(size: string): string {
  return size.replace(/\s*inch$/i, '');
}

function article(size: string): string {
  return /^[AEFHILMNORSX8]/i.test(size) ? 'an' : 'a';
}

export type PickReason = 'chart' | 'close' | 'relaxed' | 'reference';

export interface SizePick {
  size: string;
  chart: string;
  fits: boolean;
  reason: PickReason;
}

const CLOSE_OVER_CM = 2;
const RELAXED_MAX_STEPS = 2;

function referenceScore(item: CatalogItem, spec: SizeSpec, prefs: SlotPrefs): number | null {
  const g = spec.garment;
  if (item.slot === 'top') {
    if (!prefs.chestCm || !g?.chestCm) return null;
    const length = g.lengthCm ?? spec.lengthCm;
    return Math.abs(g.chestCm - prefs.chestCm) + (prefs.lengthCm && length ? 0.5 * Math.abs(length - prefs.lengthCm) : 0);
  }
  if (!prefs.hipsCm || !g?.hipsCm) return null;
  const inseam = g.inseamCm ?? spec.inseamCm;
  return Math.abs(g.hipsCm - prefs.hipsCm) + (prefs.inseamCm && inseam ? 0.3 * Math.abs(inseam - prefs.inseamCm) : 0);
}

const REFERENCE_SLACK_CM = 10;

export function referencePlausible(item: CatalogItem, prefs: SlotPrefs): boolean {
  const ref = item.slot === 'top' ? prefs.chestCm : prefs.hipsCm;
  if (!ref) return false;
  const values = chartSizes(item)
    .map((s) => (item.slot === 'top' ? item.sizeChart![s].garment?.chestCm : item.sizeChart![s].garment?.hipsCm))
    .filter((v): v is number => typeof v === 'number');
  if (values.length === 0) return false;
  return ref >= Math.min(...values) - REFERENCE_SLACK_CM && ref <= Math.max(...values) + REFERENCE_SLACK_CM;
}

export function hasReference(item: CatalogItem, prefs: SlotPrefs | undefined): boolean {
  return Boolean(prefs && (item.slot === 'top' ? prefs.chestCm : prefs.hipsCm));
}

export function pickSize(item: CatalogItem, body: SizingBody, prefs?: SlotPrefs): SizePick | null {
  const rec = recommend(item, body);
  if (!rec) return null;
  const chart = rec.size;
  const plain: SizePick = { size: chart, chart, fits: rec.fits, reason: 'chart' };
  if (!rec.fits || !prefs) return plain;
  const sizes = chartSizes(item);
  const i = sizes.indexOf(chart);

  if (hasReference(item, prefs) && referencePlausible(item, prefs)) {
    let best: { size: string; score: number; dist: number } | null = null;
    for (const [j, size] of sizes.entries()) {
      const score = referenceScore(item, item.sizeChart![size], prefs);
      if (score === null) continue;
      const dist = Math.abs(j - i);
      if (!best || score < best.score - 0.01 || (Math.abs(score - best.score) <= 0.01 && dist < best.dist)) best = { size, score, dist };
    }
    if (best) return { ...plain, size: best.size, reason: 'reference' };
  }

  if (prefs.pref === 'relaxed') {
    const last = Math.min(sizes.length - 1, i + RELAXED_MAX_STEPS);
    for (let j = i; j <= last; j += 1) {
      const g = item.sizeChart![sizes[j]].garment;
      const room = item.slot === 'top' ? g?.chestCm && g.chestCm - body.chestCm : g?.hipsCm && g.hipsCm - body.hipsCm;
      if (typeof room !== 'number') return { ...plain, size: sizes[Math.min(i + 1, sizes.length - 1)], reason: 'relaxed' };
      const ease = easeOfRoom(item.slot, room);
      if (ease === 'relaxed' || ease === 'oversized') return { ...plain, size: sizes[j], reason: 'relaxed' };
    }
    return { ...plain, size: sizes[last], reason: 'relaxed' };
  }

  if (prefs.pref === 'close' && i > 0) {
    const down = sizes[i - 1];
    const spec = item.sizeChart![down];
    const over = overCm(item, spec, body);
    const chest = spec.garment?.chestCm;
    const roomOk = item.slot !== 'top' || !chest || chest - body.chestCm >= 0;
    if (over !== null && over <= CLOSE_OVER_CM && roomOk) return { ...plain, size: down, reason: 'close' };
  }
  return { ...plain, reason: prefs.pref === 'regular' ? 'chart' : prefs.pref };
}

export function preferredSize(item: CatalogItem, body: SizingBody, prefs?: SlotPrefs): string | null {
  return pickSize(item, body, prefs)?.size ?? null;
}

export interface Borderline {
  measure: 'chestCm' | 'waistCm';
  label: string;
  sizes: string[];
}

export interface SizeAdvice extends SizePick {
  compare: string | null;
  text: string;
  borderline?: Borderline;
}

export const ESTIMATE_SD: Record<'chestCm' | 'waistCm', number> = SD_BY_SIZING.men;

export function estimateSd(body: SizingBody): Record<'chestCm' | 'waistCm', number> {
  return SD_BY_SIZING[body.sizing ?? 'men'];
}

export function borderlineOf(item: CatalogItem, body: SizingBody, prefs: SlotPrefs | undefined, pick: SizePick): Borderline | undefined {
  if (!pick.fits || pick.reason === 'reference') return undefined;
  const measure = item.slot === 'top' ? 'chestCm' : 'waistCm';
  if (body.measured?.[measure] !== false) return undefined;
  const sizes = chartSizes(item);
  const seen = new Set<string>([pick.size]);
  const sd = estimateSd(body)[measure];
  for (const d of [-sd, sd]) {
    const other = pickSize(item, { ...body, [measure]: body[measure] + d }, prefs);
    if (other?.fits) seen.add(other.size);
  }
  if (seen.size < 2) return undefined;
  const idx = [...seen].map((s) => sizes.indexOf(s));
  const range = sizes.slice(Math.min(...idx), Math.max(...idx) + 1);
  return { measure, label: measure === 'waistCm' ? 'waist' : body.sizing === 'women' ? 'bust' : 'chest', sizes: range };
}

const sizeLabel = (s: string) => (/inch$/i.test(s) ? `${formatSize(s)} waist` : formatSize(s));

export function sizeList(sizes: string[]): string {
  const names = sizes.map(formatSize);
  const joined =
    names.length > 3
      ? `${names[0]}–${names[names.length - 1]}`
      : names.length > 1
        ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
        : (names[0] ?? '');
  return sizes.some((s) => /inch$/i.test(s)) ? `${joined} waist` : joined;
}

function adviceText(item: CatalogItem, pick: SizePick, compare: string | null, body: SizingBody): string {
  const { size, chart } = pick;
  const you = `You're ${article(size)} ${sizeLabel(size)}`;
  const byChart = `${sizeLabel(chart)} by ${item.brand ?? 'UNIQLO'}'s chart.`;
  const theirs = item.slot === 'top' ? 'the top you measured' : 'the pants you measured';
  const sizes = chartSizes(item);
  const roomier = sizes[sizes.indexOf(size) + 1];
  switch (pick.reason) {
    case 'reference':
      return size === chart ? `${you}, the closest to ${theirs}.` : `${sizeLabel(size)} is the closest to ${theirs}; ${byChart}`;
    case 'relaxed': {
      if (size !== chart) return `${sizeLabel(size)} for the relaxed fit you like; ${byChart}`;
      const ease = easeFor(item, size, body);
      if (ease === 'relaxed' || ease === 'oversized') return `${you}; it's already a relaxed fit on you.`;
      return `${you}; there's no roomier size.`;
    }
    case 'close':
      if (size !== chart) return `${sizeLabel(size)} for the close fit you like; ${byChart}`;
      return sizes.indexOf(size) > 0 ? `${you}; a size down would be too small.` : `${you}, the smallest size.`;
    default:
      return `${you}${roomier && compare === roomier ? `; ${formatSize(roomier)} if you want it roomier.` : '.'}`;
  }
}

function tightestKey(item: CatalogItem, spec: SizeSpec, body: SizingBody): Girth {
  if (item.slot === 'top') return 'chestCm';
  const over = (k: 'waistCm' | 'hipsCm') => body[k] - (garmentFitsUpTo(item, spec, k) ?? Infinity);
  return over('hipsCm') > over('waistCm') ? 'hipsCm' : 'waistCm';
}

const WORDS: Record<Girth, string> = { chestCm: 'chest', waistCm: 'waist', hipsCm: 'hips' };

function oneSizeText(item: CatalogItem, pick: SizePick, body: SizingBody): string {
  const spec = item.sizeChart![pick.size];
  const stretch = spec.stretches ? ', made to stretch' : '';
  if (pick.fits) return `One size (${formatSize(pick.size)})${stretch}: it fits you.`;
  const key = tightestKey(item, spec, body);
  const g = spec.garment?.[key];
  const upTo = garmentFitsUpTo(item, spec, key);
  const about = body.measured?.[key] === false ? 'about ' : '';
  const stretchTo = upTo && typeof g === 'number' && upTo > g ? ` (stretches to about ${Math.round(upTo * 2) / 2} cm)` : '';
  const word = key === 'chestCm' && body.sizing === 'women' ? 'bust' : WORDS[key];
  const garment = typeof g === 'number' ? `, ${Math.round(g)} cm round the ${word}${stretchTo}` : '';
  return `Runs small for you: one size (${formatSize(pick.size)})${garment}; your ${word} is ${about}${Math.round(body[key])} cm.`;
}

export function sizeAdvice(item: CatalogItem, body: SizingBody, prefs?: SlotPrefs): SizeAdvice | null {
  const pick = pickSize(item, body, prefs);
  if (!pick) return null;
  if (chartSizes(item).length === 1 && garmentOnly(item.sizeChart![pick.size])) {
    return { ...pick, compare: null, text: oneSizeText(item, pick, body) };
  }
  if (!pick.fits) {
    return { ...pick, compare: null, text: `Runs small for you: even the largest size (${sizeLabel(pick.size)}) is made for a smaller body.` };
  }
  const sizes = chartSizes(item);
  const i = sizes.indexOf(pick.size);
  const borderline = borderlineOf(item, body, prefs, pick);
  if (borderline) {
    const other = borderline.sizes.find((s) => s !== pick.size) ?? null;
    const span = borderline.sizes;
    const between =
      span.length > 3 ? `Anywhere from ${sizeList([span[0]])} to ${sizeList([span[span.length - 1]])}` : `Between ${sizeList(span)}`;
    const text = `${between}: your ${borderline.label} is estimated. Likely ${article(pick.size)} ${sizeLabel(pick.size)}; measure your ${borderline.label} to be sure.`;
    return { ...pick, compare: other, text, borderline };
  }
  const compare = pick.size !== pick.chart ? pick.chart : (sizes[i + 1] ?? sizes[i - 1] ?? null);
  return { ...pick, compare, text: adviceText(item, pick, compare, body) };
}

export function sizePair(chosen: string | undefined, advice: SizeAdvice | null): { size: string; compare: string | null } | null {
  const size = chosen ?? advice?.size;
  if (!size) return null;
  if (!advice?.fits) return { size, compare: null };
  return { size, compare: size !== advice.size ? advice.size : advice.compare };
}

export function sizeDelta(item: CatalogItem, from: string, to: string): SizeDelta | undefined {
  const a = item.sizeChart?.[from];
  const b = item.sizeChart?.[to];
  if (!a || !b) return undefined;
  const diff = (x: number | undefined, y: number | undefined) => (typeof x === 'number' && typeof y === 'number' ? Math.round((y - x) * 10) / 10 : undefined);
  const out: SizeDelta = {};
  const set = (k: keyof SizeDelta, v: number | undefined) => {
    if (v !== undefined) out[k] = v;
  };
  if (item.slot === 'top') {
    set('chestCm', diff(a.garment?.chestCm, b.garment?.chestCm));
    set('lengthCm', diff(a.garment?.lengthCm ?? a.lengthCm, b.garment?.lengthCm ?? b.lengthCm));
  } else {
    set('hipsCm', diff(a.garment?.hipsCm, b.garment?.hipsCm));
    set('inseamCm', diff(a.garment?.inseamCm ?? a.inseamCm, b.garment?.inseamCm ?? b.inseamCm));
  }
  return Object.keys(out).length ? out : undefined;
}

const EASE_WORDS: Record<Ease, string> = { close: 'Close fit', regular: 'Regular fit', relaxed: 'Relaxed fit', oversized: 'Oversized' };
const LENGTH_WORDS: Record<Length, string> = {
  cropped: 'cropped',
  regular: 'hip length',
  long: 'long',
  ankle: 'ankle length',
  full: 'full length',
};

export function fitSummary(ease: Ease | undefined, length: Length | undefined): string | null {
  if (!ease && !length) return null;
  const parts = [ease ? EASE_WORDS[ease] : null, length ? LENGTH_WORDS[length] : null].filter(Boolean);
  const text = `${parts.join(', ')} on you`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
