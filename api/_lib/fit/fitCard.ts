import { CM_PER_IN, type SizingBody, type SlotPrefs, type Units } from './profile';
import type { CatalogItem, SizeSpec } from './catalogItem';
import { easeFor, estimateSd, formatSize, garmentFitsUpTo, hemLengthCm, hemline, overCm } from './sizing';

export interface FitCell {
  main: string;
  sub?: string;
}

export interface FitRow {
  label: string;
  cells: FitCell[];
}

export interface FitCard {
  sizes: string[];
  rows: FitRow[];
  notes: string[];
}

const TOP_LENGTH_PER_HEIGHT = 0.39;
const PANTS_INSEAM_ALLOWANCE_CM = 4;
const AT_HIP_CM = 2;

export function formatLength(cm: number, units: Units): string {
  if (units === 'imperial') {
    const inches = Math.round((cm / CM_PER_IN) * 2) / 2;
    return `${Object.is(inches, -0) ? 0 : inches} in`;
  }
  const rounded = Math.round(cm * 2) / 2;
  return `${Object.is(rounded, -0) ? 0 : rounded} cm`;
}

export function formatDiff(cm: number, units: Units): string {
  const text = formatLength(Math.abs(cm), units);
  if (text.startsWith('0 ')) return 'same';
  return `${cm > 0 ? '+' : '−'}${text}`;
}

function rangeText([min, max]: [number, number], units: Units): string {
  if (min === max) return formatLength(min, units);
  const [a, b] = [formatLength(min, units), formatLength(max, units)];
  return `${a.split(' ')[0]}–${b}`;
}

function roomCell(item: CatalogItem, size: string, room: number, body: SizingBody, units: Units, girth?: 'chestCm' | 'hipsCm'): FitCell {
  const ease = easeFor(item, size, body);
  if (room < -0.5) {
    const spec = item.sizeChart?.[size];
    const over = spec ? overCm(item, spec, body) : null;
    if (over !== null && over <= 0) return { main: `stretches ${formatLength(-room, units)}`, sub: 'snug by design' };
    const key = girth ?? (item.slot === 'top' ? 'chestCm' : 'hipsCm');
    const g = spec?.garment?.[key];
    const upTo = spec ? garmentFitsUpTo(item, spec, key) : undefined;
    const stretch = typeof g === 'number' && upTo !== undefined && upTo > g && !spec?.body ? `stretches to ${formatLength(upTo, units)}` : 'close';
    return { main: `${formatLength(-room, units)} tight`, sub: stretch };
  }
  return { main: formatLength(Math.max(0, room), units), sub: ease };
}

function topLength(spec: SizeSpec, body: SizingBody, units: Units): FitCell | null {
  const length = spec.garment?.lengthCm ?? spec.lengthCm;
  if (!length) return null;
  const d = length - TOP_LENGTH_PER_HEIGHT * body.heightCm;
  const sub = Math.abs(d) <= AT_HIP_CM ? 'at the hip' : `${formatLength(Math.abs(d), units)} ${d > 0 ? 'below' : 'above'} hip`;
  return { main: formatLength(length, units), sub };
}

function hemCell(item: CatalogItem, size: string, body: SizingBody, units: Units): FitCell | null {
  const length = hemLengthCm(item, size);
  const where = hemline(item, size, body);
  if (!length || !where) return null;
  return { main: `${length.graded ? 'about ' : ''}${formatLength(length.cm, units)}`, sub: where };
}

function bodyRangeCell(range: [number, number] | undefined, mine: number, units: Units): FitCell | null {
  if (!range) return null;
  const [min, max] = range;
  const sub = mine > max ? `snug by ${formatLength(mine - max, units)}` : mine < min ? `loose by ${formatLength(min - mine, units)}` : 'fits you';
  return { main: rangeText(range, units), sub };
}

function pantsLength(spec: SizeSpec, body: SizingBody, units: Units): FitCell | null {
  const inseam = spec.garment?.inseamCm ?? spec.inseamCm;
  if (!inseam) return null;
  const d = inseam - (body.inseamCm - PANTS_INSEAM_ALLOWANCE_CM);
  const sub = d <= -10 ? 'cropped' : d <= -4 ? 'ankle length' : d <= 5 ? 'full length' : 'stacks on the shoe';
  return { main: formatLength(inseam, units), sub };
}

function garmentWaistCell(item: CatalogItem, spec: SizeSpec, body: SizingBody, units: Units): FitCell | null {
  const g = spec.garment?.waistCm;
  const upTo = garmentFitsUpTo(item, spec, 'waistCm');
  if (typeof g !== 'number' || upTo === undefined) return null;
  const sub =
    body.waistCm > upTo
      ? `snug by ${formatLength(body.waistCm - upTo, units)}`
      : spec.stretches && body.waistCm > g
        ? `stretches to fit (to ${formatLength(upTo, units)})`
        : 'fits your waist';
  return { main: formatLength(g, units), sub };
}

function waistCell(item: CatalogItem, spec: SizeSpec, body: SizingBody, units: Units): FitCell | null {
  const range = spec.body?.waistCm ?? (spec.waistCm ? ([spec.waistCm, spec.waistCm] as [number, number]) : undefined);
  if (!range) return garmentWaistCell(item, spec, body, units);
  const [min, max] = range;
  const tolerance = min === max ? 1.5 : 0;
  const sub =
    body.waistCm > max + tolerance
      ? `snug by ${formatLength(body.waistCm - max, units)}`
      : body.waistCm < min - tolerance
        ? `loose by ${formatLength(min - body.waistCm, units)}`
        : 'fits your waist';
  return { main: rangeText(range, units), sub };
}

function plain(v: number | undefined, units: Units): FitCell | null {
  return typeof v === 'number' ? { main: formatLength(v, units) } : null;
}

function versusCell(parts: [string, number | undefined, number | undefined][], units: Units): FitCell | null {
  const known = parts.filter((p): p is [string, number, number] => typeof p[1] === 'number' && typeof p[2] === 'number');
  if (known.length === 0) return null;
  const [first, second] = known.map(([label, theirs, mine]) => `${formatDiff(theirs - mine, units)} ${label}`);
  return second ? { main: first, sub: second } : { main: first };
}

function row(label: string, cells: (FitCell | null)[]): FitRow | null {
  if (cells.every((c) => c === null)) return null;
  return { label, cells: cells.map((c) => c ?? { main: '—' }) };
}

export function fitCard(item: CatalogItem, sizes: string[], body: SizingBody, units: Units, prefs?: SlotPrefs): FitCard | null {
  const specs = sizes.map((s) => item.sizeChart?.[s]).filter((s): s is SizeSpec => Boolean(s));
  if (specs.length === 0 || specs.length !== sizes.length) return null;
  const rows: (FitRow | null)[] = [];
  const notes: string[] = [];

  const bust = body.sizing === 'women' ? 'bust' : 'chest';
  if (item.slot === 'top') {
    rows.push(
      row(
        `${bust === 'bust' ? 'Bust' : 'Chest'} room`,
        specs.map((spec, i) =>
          spec.garment?.chestCm
            ? roomCell(item, sizes[i], spec.garment.chestCm - body.chestCm, body, units)
            : spec.body?.chestCm
              ? { main: rangeText(spec.body.chestCm, units), sub: `body ${bust}` }
              : null,
        ),
      ),
      ...(item.shape === 'dress'
        ? [
            row('Waist', specs.map((spec) => bodyRangeCell(spec.body?.waistCm, body.waistCm, units))),
            row(
              'Hip room',
              specs.map((spec, i) =>
                spec.garment?.hipsCm ? roomCell(item, sizes[i], spec.garment.hipsCm - body.hipsCm, body, units, 'hipsCm') : bodyRangeCell(spec.body?.hipsCm, body.hipsCm, units),
              ),
            ),
            row('Length', sizes.map((size) => hemCell(item, size, body, units))),
          ]
        : [row('Length', specs.map((spec) => topLength(spec, body, units)))]),
      row('Shoulders', specs.map((spec) => plain(spec.garment?.shoulderCm, units))),
      row('Sleeve', specs.map((spec) => plain(spec.garment?.sleeveCm, units))),
    );
    if (prefs?.chestCm) {
      rows.push(
        row(
          'vs your top',
          specs.map((spec) =>
            versusCell(
              [
                ['chest', spec.garment?.chestCm, prefs.chestCm],
                ['length', spec.garment?.lengthCm ?? spec.lengthCm, prefs.lengthCm],
              ],
              units,
            ),
          ),
        ),
      );
    }
    if (body.measured?.chestCm === false) {
      const sd = units === 'imperial' ? `±${Math.round(estimateSd(body).chestCm / CM_PER_IN * 2) / 2} in` : `±${Math.round(estimateSd(body).chestCm)} cm`;
      notes.push(`Room is against your estimated ${bust} (${sd}); measure it for exact numbers.`);
    }
  } else {
    rows.push(
      row('Waist', specs.map((spec) => waistCell(item, spec, body, units))),
      row(
        'Hip room',
        specs.map((spec, i) => (spec.garment?.hipsCm ? roomCell(item, sizes[i], spec.garment.hipsCm - body.hipsCm, body, units) : null)),
      ),
      item.shape === 'pants' ? row('Inseam', specs.map((spec) => pantsLength(spec, body, units))) : row(item.shape === 'shorts' ? 'Inseam' : 'Length', sizes.map((size) => hemCell(item, size, body, units))),
      row('Thigh', specs.map((spec) => plain(spec.garment?.thighCm, units))),
    );
    if (prefs?.hipsCm) {
      rows.push(
        row(
          'vs your pants',
          specs.map((spec) =>
            versusCell(
              [
                ['hips', spec.garment?.hipsCm, prefs.hipsCm],
                ['inseam', spec.garment?.inseamCm ?? spec.inseamCm, prefs.inseamCm],
              ],
              units,
            ),
          ),
        ),
      );
    }
    const estimated = (['waistCm', 'hipsCm', 'inseamCm'] as const).filter((k) => body.measured?.[k] === false);
    if (estimated.length) {
      const names = estimated.map((k) => k.replace('Cm', '')).join(', ').replace(/, ([^,]*)$/, ' and $1');
      notes.push(`Your ${names} ${estimated.length > 1 ? 'are' : 'is'} estimated from height and weight; measure for exact numbers.`);
    }
  }
  notes.unshift('Room = garment measurement minus yours, all the way around.');
  return { sizes: sizes.map(formatSize), rows: rows.filter((r): r is FitRow => r !== null), notes };
}
