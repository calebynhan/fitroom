import {
  EMPTY_PROFILE,
  FIT_PREFS,
  LIMITS,
  OPTIONAL,
  displayRange,
  fitPrefs,
  fromDisplay,
  sizingBody,
  unitLabel,
  type FitPref,
  type MeasureKey,
  type Profile,
  type Sizing,
  type SizingBody,
  type Units,
} from '../fit/profile';
import { brandName, isOnePiece, noChartText } from '../fit/catalogItem';
import { fitCard, formatLength, type FitCard } from '../fit/fitCard';
import { chartSizes, easeFor, easeOfRoom, fitSummary, formatSize, garmentOnly, lengthFor, recommend, shortSize, sizeAdvice, sizePair } from '../fit/sizing';
import type { Ease } from '../look';
import type { CatalogItem, SizeSpec } from '../uniqlo';

export interface BodyInput {
  units?: unknown;
  sizing?: unknown;
  height?: unknown;
  weight?: unknown;
  chest?: unknown;
  bust?: unknown;
  waist?: unknown;
  hips?: unknown;
  inseam?: unknown;
  fit?: unknown;
  ownGarment?: unknown;
}

export type BodyResult =
  | { ok: true; body: SizingBody; profile: Profile; units: Units; sizing: Sizing; sizingSaid: boolean }
  | { ok: false; message: string };

const FIELDS: [keyof BodyInput, MeasureKey][] = [
  ['height', 'heightCm'],
  ['weight', 'weightKg'],
  ['chest', 'chestCm'],
  ['waist', 'waistCm'],
  ['hips', 'hipsCm'],
  ['inseam', 'inseamCm'],
];
const GARMENT_FIELDS: [string, MeasureKey][] = [
  ['chestFlat', 'refTopChestFlatCm'],
  ['length', 'refTopLengthCm'],
  ['hipsFlat', 'refBottomHipsFlatCm'],
  ['inseam', 'refBottomInseamCm'],
];
const NAMES: Partial<Record<MeasureKey, string>> = {
  heightCm: 'Height',
  weightKg: 'Weight',
  chestCm: 'Chest',
  waistCm: 'Waist',
  hipsCm: 'Hips',
  inseamCm: 'Inseam',
  refTopChestFlatCm: 'Your top laid flat, armpit to armpit,',
  refTopLengthCm: 'Your top length',
  refBottomHipsFlatCm: 'Your pants laid flat across the hips',
  refBottomInseamCm: 'Your pants inseam',
};

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function rangeHint(key: MeasureKey, units: Units): string {
  const [min, max] = displayRange(key, units);
  return `${min}–${max} ${unitLabel(key, units)}`;
}

export function sizingFor(raw: unknown, item: Pick<CatalogItem, 'gender'>): { sizing: Sizing; said: boolean } {
  if (raw === 'women' || raw === 'men') return { sizing: raw, said: true };
  return { sizing: item.gender === 'women' ? 'women' : 'men', said: false };
}

export function parseBody(input: BodyInput, item: Pick<CatalogItem, 'slot' | 'gender'>): BodyResult {
  const slot = item.slot;
  const units: Units = input.units === 'metric' ? 'metric' : 'imperial';
  const { sizing, said } = sizingFor(input.sizing, item);
  const profile: Profile = { ...EMPTY_PROFILE, units, sizing };
  const name = (key: MeasureKey) => (key === 'chestCm' && sizing === 'women' ? 'Bust' : NAMES[key]);
  const set = (key: MeasureKey, raw: unknown, required: boolean): string | null => {
    const shown = num(raw);
    if (shown === null) {
      if (raw !== undefined && raw !== null) return `${name(key)} must be a number in ${unitLabel(key, units)}.`;
      return required ? `${name(key)} is needed (${unitLabel(key, units)}).` : null;
    }
    const metric = fromDisplay(key, shown, units);
    const [min, max] = LIMITS[key];
    if (metric < min || metric > max) return `${name(key)} ${shown} ${unitLabel(key, units)} is outside ${rangeHint(key, units)}.`;
    (profile as unknown as Record<MeasureKey, number>)[key] = metric;
    return null;
  };
  for (const [field, key] of FIELDS) {
    const raw = field === 'chest' && (input.chest === undefined || input.chest === null) ? input.bust : input[field];
    const problem = set(key, raw, key === 'heightCm' || key === 'weightKg');
    if (problem) return { ok: false, message: problem };
  }
  if (input.ownGarment && typeof input.ownGarment === 'object') {
    const garment = input.ownGarment as Record<string, unknown>;
    for (const [field, key] of GARMENT_FIELDS) {
      const problem = set(key, garment[field], false);
      if (problem) return { ok: false, message: problem };
    }
  }
  const pref: FitPref = (FIT_PREFS as readonly unknown[]).includes(input.fit) ? (input.fit as FitPref) : 'regular';
  if (slot === 'top') profile.fitTop = pref;
  else profile.fitBottom = pref;
  const body = sizingBody(profile);
  if (!body) return { ok: false, message: `Height and weight are needed (${rangeHint('heightCm', units)}, ${rangeHint('weightKg', units)}).` };
  return { ok: true, body, profile, units, sizing, sizingSaid: said };
}

export function matchSize(item: CatalogItem, raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const want = raw.trim().toLowerCase().replace(/["”\s]|inch(es)?$/g, '');
  return chartSizes(item).find((s) => s.toLowerCase() === raw.trim().toLowerCase() || shortSize(s).toLowerCase() === want) ?? null;
}

export interface SizeResult {
  size: string | null;
  sizeLabel: string | null;
  asked: string | null;
  askedLabel: string | null;
  pick: { size: string; chart: string; fits: boolean; reason: string } | null;
  text: string;
  compare: string | null;
  borderline: { measure: string; sizes: string[] } | null;
  summary: string | null;
  askedSummary: string | null;
  card: FitCard | null;
  cardSizes: string[];
  estimated: string[];
  units: Units;
  sizing: Sizing;
}

export function measureWord(key: string, sizing: Sizing | undefined): string {
  const word = key.replace('Cm', '');
  return word === 'chest' && sizing === 'women' ? 'bust' : word;
}

export function adviseSize(item: CatalogItem, parsed: Extract<BodyResult, { ok: true }>, asked?: string | null): SizeResult {
  const { body, profile, units, sizing } = parsed;
  const prefs = fitPrefs(profile)[item.slot];
  const advice = sizeAdvice(item, body, prefs);
  const relevant = item.slot === 'top' ? ['chestCm'] : ['waistCm', 'hipsCm', 'inseamCm'];
  const estimated = OPTIONAL.filter((k) => relevant.includes(k) && body.measured?.[k] === false).map((k) => measureWord(k, sizing));
  if (!advice) {
    return {
      size: null,
      sizeLabel: null,
      asked: null,
      askedLabel: null,
      pick: null,
      text: noChartText(item),
      compare: null,
      borderline: null,
      summary: null,
      askedSummary: null,
      card: null,
      cardSizes: [],
      estimated,
      units,
      sizing,
    };
  }
  const other = asked && asked !== advice.size ? asked : null;
  const cardSizes = [advice.size, other ?? sizePair(undefined, advice)?.compare].filter((s): s is string => typeof s === 'string');
  const text =
    other && advice.fits ? `${advice.text} You asked about ${formatSize(other)}: the fit card compares it with ${formatSize(advice.size)}.` : advice.text;
  return {
    size: advice.size,
    sizeLabel: formatSize(advice.size),
    asked: other,
    askedLabel: other ? formatSize(other) : null,
    pick: { size: advice.size, chart: advice.chart, fits: advice.fits, reason: advice.reason },
    text,
    compare: cardSizes[1] ?? null,
    borderline: advice.borderline ? { measure: advice.borderline.label, sizes: advice.borderline.sizes.map(formatSize) } : null,
    summary: fitSummary(easeFor(item, advice.size, body), lengthFor(item, advice.size, body)),
    askedSummary: other ? fitSummary(easeFor(item, other, body), lengthFor(item, other, body)) : null,
    card: fitCard(item, cardSizes, body, units, prefs),
    cardSizes,
    estimated,
    units,
    sizing,
  };
}

export interface ChartRow {
  size: string;
  label: string;
  cells: string[];
}

export interface SizeChartResult {
  columns: string[];
  rows: ChartRow[];
  cut: { ease: Ease; roomText: string } | null;
  match: { size: string; label: string; fits: boolean; text: string } | null;
  units: Units;
}

const range = (r: [number, number] | undefined, max: number | undefined, units: Units): string | null => {
  if (r) return r[0] === r[1] ? formatLength(r[0], units) : `${formatLength(r[0], units).split(' ')[0]}–${formatLength(r[1], units)}`;
  return typeof max === 'number' ? `up to ${formatLength(max, units)}` : null;
};
const len = (v: number | undefined, units: Units) => (typeof v === 'number' ? formatLength(v, units) : null);

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export function sizeChartFor(
  item: CatalogItem,
  units: Units,
  measure: { chestCm?: number; waistCm?: number; hipsCm?: number } = {},
): SizeChartResult | null {
  const sizes = chartSizes(item);
  if (sizes.length === 0) return null;
  const top = item.slot === 'top';
  const dress = isOnePiece(item);
  const short = item.shape === 'skirt' || item.shape === 'shorts';
  const women = item.gender === 'women' || dress || item.shape === 'skirt';
  const bust = women ? 'Bust' : 'Chest';
  const waist = women ? 'Natural waist' : 'Waist';
  const columns = top
    ? [
        `${bust} (body)`,
        ...(women ? [`${waist} (body)`, 'Hips (body)'] : []),
        `${bust} (garment)`,
        ...(dress ? ['Waist (garment)', 'Hips (garment)'] : []),
        'Length',
        'Sleeve',
        'Shoulders',
      ]
    : [`${waist} (body)`, ...(women || short ? ['Hips (body)'] : []), 'Waist (garment)', 'Hips (garment)', ...(short ? ['Length'] : []), 'Inseam', 'Thigh', 'Rise'];
  const rows = sizes.map((size) => {
    const spec = item.sizeChart![size];
    const g = spec.garment ?? {};
    const b = spec.body ?? {};
    const cells = top
      ? [
          range(b.chestCm, spec.chestCm, units),
          ...(women ? [range(b.waistCm, spec.waistCm, units), range(b.hipsCm, spec.hipsCm, units)] : []),
          len(g.chestCm, units),
          ...(dress ? [len(g.waistCm, units), len(g.hipsCm, units)] : []),
          len(g.lengthCm ?? spec.lengthCm, units),
          len(g.sleeveCm, units),
          len(g.shoulderCm, units),
        ]
      : [
          range(b.waistCm, spec.waistCm, units),
          ...(women || short ? [range(b.hipsCm, spec.hipsCm, units)] : []),
          len(g.waistCm, units),
          len(g.hipsCm, units),
          ...(short ? [len(g.lengthCm ?? spec.lengthCm, units)] : []),
          len(g.inseamCm ?? spec.inseamCm, units),
          len(g.thighCm, units),
          len(g.riseCm, units),
        ];
    return { size, label: formatSize(size), cells: cells.map((c) => c ?? '—') };
  });
  const keep = columns.map((_, i) => rows.some((r) => r.cells[i] !== '—'));
  const result: SizeChartResult = {
    columns: columns.filter((_, i) => keep[i]),
    rows: rows.map((r) => ({ ...r, cells: r.cells.filter((_, i) => keep[i]) })),
    cut: null,
    match: null,
    units,
  };
  const around = top ? bust.toLowerCase() : 'hips';
  const rooms = sizes
    .map((s) => {
      const spec = item.sizeChart![s];
      return top
        ? spec.garment?.chestCm && spec.chestCm ? spec.garment.chestCm - spec.chestCm : null
        : spec.garment?.hipsCm && spec.hipsCm ? spec.garment.hipsCm - spec.hipsCm : null;
    })
    .filter((v): v is number => typeof v === 'number');
  const room = median(rooms);
  if (room !== null) {
    const ease = easeOfRoom(item.slot, room);
    result.cut = {
      ease,
      roomText:
        room >= 0
          ? `each size measures about ${formatLength(room, units)} more around the ${around} than the largest body it's made for`
          : `each size measures about ${formatLength(-room, units)} less around the ${around} than the largest body it's made for (a stretch fit)`,
    };
  }
  const deciding = top ? measure.chestCm : measure.waistCm;
  if (typeof deciding === 'number') {
    const body = {
      heightCm: 0,
      weightKg: 0,
      chestCm: measure.chestCm ?? 0,
      waistCm: measure.waistCm ?? 0,
      hipsCm: measure.hipsCm ?? 0,
      inseamCm: 0,
      measured: { chestCm: measure.chestCm !== undefined, waistCm: measure.waistCm !== undefined, hipsCm: measure.hipsCm !== undefined, inseamCm: false },
      sizing: women ? 'women' : 'men',
    } as SizingBody;
    const rec = recommend(item, body);
    if (rec) {
      const what = top ? `A ${formatLength(measure.chestCm!, units)} ${bust.toLowerCase()}` : `A ${formatLength(measure.waistCm!, units)} ${waist.toLowerCase()}`;
      const label = formatSize(rec.size);
      const oneSize = sizes.length === 1 && garmentOnly(item.sizeChart![rec.size]);
      const chart = `by ${brandName(item)}'s chart`;
      result.match = {
        size: rec.size,
        label,
        fits: rec.fits,
        text: oneSize
          ? rec.fits
            ? `${what} fits the one size (${label}), going by the garment's own measurements.`
            : `${what} is more than the one size (${label}) fits, going by the garment's own measurements.`
          : rec.fits
            ? `${what} is ${/^[AEFHILMNORSX8]/i.test(rec.size) ? 'an' : 'a'} ${label} ${chart}.`
            : `${what} is over even the largest size (${label}) ${chart}.`,
      };
    }
  }
  return result;
}

export function generalChartItem(items: CatalogItem[], slot: CatalogItem['slot'], letterSizes: boolean): CatalogItem | null {
  const votes = new Map<string, Map<string, { spec: SizeSpec; n: number }>>();
  for (const item of items) {
    if (item.slot !== slot) continue;
    for (const size of chartSizes(item)) {
      if (/inch$/i.test(size) === letterSizes) continue;
      const spec = item.sizeChart![size];
      const key = JSON.stringify(slot === 'top' ? [spec.body?.chestCm, spec.chestCm] : [spec.body?.waistCm, spec.waistCm]);
      const bySize = votes.get(size) ?? new Map();
      const hit = bySize.get(key) ?? { spec: { chestCm: spec.chestCm, waistCm: spec.waistCm, hipsCm: spec.hipsCm, body: spec.body }, n: 0 };
      hit.n += 1;
      bySize.set(key, hit);
      votes.set(size, bySize);
    }
  }
  if (votes.size === 0) return null;
  const order = (s: string) => {
    const inch = s.match(/^(\d+)\s*inch$/i);
    if (inch) return Number(inch[1]);
    const letters = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL'];
    return letters.indexOf(s.toUpperCase());
  };
  const sizes = [...votes.keys()].sort((a, b) => order(a) - order(b));
  const sizeChart: Record<string, SizeSpec> = {};
  for (const size of sizes) {
    const best = [...votes.get(size)!.values()].sort((a, b) => b.n - a.n)[0];
    sizeChart[size] = best.spec;
  }
  return {
    id: `general-${slot}`,
    name: slot === 'top' ? "UNIQLO men's tops" : letterSizes ? "UNIQLO men's pants (S–XXL)" : "UNIQLO men's jeans and chinos (inch sizes)",
    price: 0,
    salePrice: null,
    slot,
    shape: slot === 'top' ? 'tee' : 'pants',
    fabric: '',
    fit: 'regular',
    url: 'https://www.uniqlo.com/us/en/',
    colors: [],
    sizes,
    sizeChart,
  };
}

export function chartLines(chart: SizeChartResult): string[] {
  return chart.rows.map((r) => `- ${r.label}: ${chart.columns.map((c, i) => `${c} ${r.cells[i]}`).filter((t) => !t.endsWith('—')).join(', ')}`);
}

export function cardLines(card: FitCard): string[] {
  const head = `Fit card (${card.sizes.join(' vs ')}):`;
  const rows = card.rows.map((r) => `- ${r.label}: ${r.cells.map((c) => (c.sub ? `${c.main} (${c.sub})` : c.main)).join(' | ')}`);
  return [head, ...rows, ...card.notes.map((n) => `Note: ${n}`)];
}
