// The sizing sweep behind `npm run eval`: the shipped size pick, advice and fit card over every catalog item x the
// quality audit's body grid (docs/quality-audit.md: 155-200 cm every 5 cm x BMI 17-35 every 2, height and weight only,
// so every other measurement is the ANSUR estimate). Counts what must never happen (the eval fails if any count rises)
// and how often a 1-SD error in the estimate would change the size (information, no target: only better measurements
// lower it, and the "Between S and M" count is what's gated).
import { EMPTY_PROFILE, fitPrefs, sizingBody, type FitPref, type Profile, type SizingBody } from '../body/profile';
import type { CatalogItem } from '../catalog/types';
import { fitCard } from '../fit/fitCard';
import { chartSizes, ESTIMATE_SD, pickSize, sizeAdvice } from '../fit/sizing';

const PREFS: readonly FitPref[] = ['close', 'regular', 'relaxed'];
const BAD_CELL = /NaN|undefined|Infinity|—/;
const HEAVIER_KG = 10;
const MAX_WEIGHT_KG = 180;

export interface SizingSweep {
  items: number;
  bodies: number;
  /** item x body pairs. */
  cases: number;
  /** No size advice, or no fit card for it. */
  noAnswer: number;
  /** Fit card cells reading NaN, undefined, Infinity or a dash. */
  badCells: number;
  /** The same body 10 kg heavier gets a smaller size. */
  heavierSmaller: number;
  /** close > regular or regular > relaxed. */
  prefOrder: number;
  /** The recommended size called "tight" while the body is inside its range (a stretch fit). */
  tightInRange: number;
  /** "Between S and M" shown when a 1-SD error changes nothing, or missing when it does, or shown for a typed number. */
  mislabelled: number;
  /**
   * Share of 1-SD errors in the deciding estimate (each case, each direction once) that change the Regular size: the
   * audit's "a 1-SD measurement error changes the recommended top in 41% and pants in 54%".
   */
  flipRate: { tops: number; pants: number };
}

/** The audit's 100 men's bodies: 155-200 cm every 5 cm x BMI 17-35 every 2. */
export function auditBodies(): Profile[] {
  const out: Profile[] = [];
  for (let h = 155; h <= 200; h += 5) for (let bmi = 17; bmi <= 35; bmi += 2) out.push({ ...EMPTY_PROFILE, heightCm: h, weightKg: Math.round(bmi * (h / 100) ** 2) });
  return out;
}

const decidingMeasure = (item: CatalogItem): keyof typeof ESTIMATE_SD => (item.slot === 'top' ? 'chestCm' : 'waistCm');

function answerProblems(item: CatalogItem, p: Profile): { noAnswer: number; badCells: number } {
  const body = sizingBody(p)!;
  const advice = sizeAdvice(item, body, fitPrefs(p)[item.slot]);
  if (!advice) return { noAnswer: 1, badCells: 0 };
  const card = fitCard(item, advice.compare ? [advice.size, advice.compare] : [advice.size], body, 'metric');
  if (!card) return { noAnswer: 1, badCells: 0 };
  const cells = card.rows.flatMap((row) => row.cells);
  return { noAnswer: 0, badCells: cells.filter((c) => BAD_CELL.test(`${c.main} ${c.sub ?? ''}`)).length };
}

function orderProblems(item: CatalogItem, p: Profile): { heavierSmaller: number; prefOrder: number } {
  const sizes = chartSizes(item);
  const body = sizingBody(p)!;
  const at = (b: SizingBody, pref?: FitPref) => sizes.indexOf(pickSize(item, b, pref ? { pref } : undefined)?.size ?? '');
  const heavy = sizingBody({ ...p, weightKg: Math.min(MAX_WEIGHT_KG, (p.weightKg ?? 0) + HEAVIER_KG) })!;
  const [close, regular, relaxed] = PREFS.map((pref) => at(body, pref));
  return { heavierSmaller: at(heavy) < at(body) ? 1 : 0, prefOrder: close > regular || regular > relaxed ? 1 : 0 };
}

function tightInRange(item: CatalogItem, p: Profile): number {
  const body = sizingBody(p)!;
  const pick = pickSize(item, body);
  if (!pick?.fits) return 0;
  const room = fitCard(item, [pick.size], body, 'metric')?.rows[item.slot === 'top' ? 0 : 1]?.cells[0];
  return room && /tight/.test(room.main) ? 1 : 0;
}

/**
 * The Phase 2 gate for one preference: "Between S and M" exactly when a 1-SD error either way changes a fitting size,
 * and never for a typed measurement. 1 = labelled wrongly.
 */
function mislabelled(item: CatalogItem, p: Profile, pref: FitPref): number {
  const m = decidingMeasure(item);
  const body = sizingBody(p)!;
  const prefs = { pref };
  const advice = sizeAdvice(item, body, prefs);
  if (!advice?.fits) return 0;
  const flipped = [-ESTIMATE_SD[m], ESTIMATE_SD[m]].some((d) => {
    const shifted = pickSize(item, { ...body, [m]: body[m] + d }, prefs);
    return Boolean(shifted?.fits && shifted.size !== advice.size);
  });
  const typed = sizeAdvice(item, sizingBody({ ...p, [m]: body[m] })!, prefs);
  return Boolean(advice.borderline) !== flipped || typed?.borderline !== undefined ? 1 : 0;
}

/** How many of the two 1-SD errors (down, up) in the deciding estimate change the Regular size: 0, 1 or 2. */
function flips(item: CatalogItem, p: Profile): number {
  const m = decidingMeasure(item);
  const body = sizingBody(p)!;
  const size = pickSize(item, body)?.size;
  return [-ESTIMATE_SD[m], ESTIMATE_SD[m]].filter((d) => pickSize(item, { ...body, [m]: body[m] + d })?.size !== size).length;
}

export function sizingSweep(items: CatalogItem[], bodies: Profile[] = auditBodies()): SizingSweep {
  const out: SizingSweep = { items: items.length, bodies: bodies.length, cases: 0, noAnswer: 0, badCells: 0, heavierSmaller: 0, prefOrder: 0, tightInRange: 0, mislabelled: 0, flipRate: { tops: 0, pants: 0 } };
  const errors = { top: { n: 0, flips: 0 }, bottom: { n: 0, flips: 0 } };
  for (const item of items) {
    for (const p of bodies) {
      const answer = answerProblems(item, p);
      const order = orderProblems(item, p);
      out.cases += 1;
      out.noAnswer += answer.noAnswer;
      out.badCells += answer.badCells;
      out.heavierSmaller += order.heavierSmaller;
      out.prefOrder += order.prefOrder;
      out.tightInRange += tightInRange(item, p);
      for (const pref of PREFS) out.mislabelled += mislabelled(item, p, pref);
      errors[item.slot].n += 2;
      errors[item.slot].flips += flips(item, p);
    }
  }
  const rate = (f: { n: number; flips: number }) => (f.n ? f.flips / f.n : 0);
  return { ...out, flipRate: { tops: rate(errors.top), pants: rate(errors.bottom) } };
}
