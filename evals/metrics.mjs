// What `npm run eval` measures, which way is better, and where each number comes from. Kinds and fields: compare.mjs.
// `data` = { webTests, rootTests (vitest JSON reports), measure (web/e2e/eval.mjs: { sizing, photo, page }) }.
import { summarizeVitest } from './compare.mjs';

const LOCK_TESTS = /web\/src\/tryon\/(hemLock|sleeveLock|hemShown)\.test\.ts$/;
const web = (d) => summarizeVitest(d.webTests);
const locks = (d) => summarizeVitest(d.webTests, (name) => LOCK_TESTS.test(name));
const root = (d) => summarizeVitest(d.rootTests);
const sizing = (d) => d.measure.sizing;
const photo = (d) => d.measure.photo;

const TESTS = 'Unit tests (vitest)';
const SWEEP = "Sizing sweep: every catalog item x the audit's 100 bodies, shipped pickSize / sizeAdvice / fitCard";
const PHOTO = 'Try-on fixture: metrics.ts scoreTryOn on e2e/fixtures (person.png -> space-result.jpg)';
const CAPS = 'Capabilities (recorded, allowed to fail)';
const count = (id, group, label, value) => ({ id, group, label, kind: 'gate', better: 'lower', must: 0, value });

export const METRICS = [
  count('tests.web.failed', TESTS, 'web: failed (or did not load)', (d) => web(d).failed),
  { id: 'tests.web.passed', group: TESTS, label: 'web: passed', kind: 'gate', better: 'higher', value: (d) => web(d).passed },
  count('tests.locks.failed', TESTS, 'hem + sleeve lock (hemLock, sleeveLock, hemShown): failed', (d) => locks(d).failed),
  { id: 'tests.locks.passed', group: TESTS, label: 'hem + sleeve lock: passed', kind: 'gate', better: 'higher', value: (d) => locks(d).passed },
  count('tests.root.failed', TESTS, 'api + scripts + evals: failed (or did not load)', (d) => root(d).failed),
  { id: 'tests.root.passed', group: TESTS, label: 'api + scripts + evals: passed', kind: 'gate', better: 'higher', value: (d) => root(d).passed },

  { id: 'sizing.cases', group: SWEEP, label: 'item x body cases checked', kind: 'gate', better: 'higher', value: (d) => sizing(d).cases },
  count('sizing.noAnswer', SWEEP, 'no size, or no fit card', (d) => sizing(d).noAnswer),
  count('sizing.badCells', SWEEP, 'fit card cells with NaN, undefined or a dash', (d) => sizing(d).badCells),
  count('sizing.heavierSmaller', SWEEP, 'monotonic: 10 kg heavier got a smaller size', (d) => sizing(d).heavierSmaller),
  count('sizing.prefOrder', SWEEP, 'ordered: Close <= Regular <= Relaxed broken', (d) => sizing(d).prefOrder),
  count('sizing.tightInRange', SWEEP, '"tight" with the body inside the size\'s range', (d) => sizing(d).tightInRange),
  count('sizing.mislabelled', SWEEP, '"Between S and M" wrong, missing, or on a typed number', (d) => sizing(d).mislabelled),

  { id: 'tryon.identityDrift', group: PHOTO, label: 'identity drift above the top (mean RGB diff; 0-3 untouched)', kind: 'gate', better: 'lower', tolerance: 0.1, digits: 2, value: (d) => photo(d).top.aboveGarment },
  { id: 'tryon.topColourDE', group: PHOTO, label: 'top colour dE vs UNIQLO swatch (Crew Neck T, Black)', kind: 'gate', better: 'lower', tolerance: 0.1, digits: 2, value: (d) => photo(d).top.colourDE },
  { id: 'tryon.bottomColourDE', group: PHOTO, label: 'bottoms colour dE vs swatch (beige over beige: reads folds)', kind: 'info', digits: 2, value: (d) => photo(d).bottom?.colourDE ?? null },
  { id: 'tryon.landmarks', group: PHOTO, label: 'pose landmarks found (1 = yes; without, the hem lock never runs)', kind: 'gate', better: 'higher', must: 1, value: (d) => (photo(d).landmarks ? 1 : 0) },
  count('tryon.pageErrors', PHOTO, 'console errors and exceptions on the eval page', (d) => d.measure.page.consoleErrors.filter((e) => !e.ignored).length + d.measure.page.pageErrors.length),

  { id: 'capability.sizeUpRoomier', group: CAPS, label: 'size up looks roomier: photo width gain / chart gain', kind: 'capability', better: 'higher', target: 0.5, digits: 2, value: (d) => photo(d).roomier.ratio ?? null },
  { id: 'capability.flipRate.tops', group: CAPS, label: 'size flips with a 1-SD estimate error: tops', kind: 'capability', better: 'lower', target: 0.2, format: 'percent', value: (d) => sizing(d).flipRate.tops },
  { id: 'capability.flipRate.pants', group: CAPS, label: 'size flips with a 1-SD estimate error: pants', kind: 'capability', better: 'lower', target: 0.2, format: 'percent', value: (d) => sizing(d).flipRate.pants },
];

/** { id: value } for every metric; a value that can't be read (a step's output is missing a field) is null. */
export function valuesOf(data) {
  return Object.fromEntries(
    METRICS.map((m) => {
      try {
        const v = m.value(data);
        return [m.id, typeof v === 'number' && Number.isFinite(v) ? v : null];
      } catch {
        return [m.id, null];
      }
    }),
  );
}

/** Lines under the table that say what the photo numbers rest on. */
export function notes(data) {
  const r = photo(data)?.roomier;
  if (!r) return [];
  const at = (s) => (s ? `${s.size} ${s.widthCm === null ? 'unread' : `${s.widthCm.toFixed(1)} cm`} (${s.lock})` : '?');
  const lines = [`size up: chest width in the photo ${at(r.pick)} -> ${at(r.up)}`];
  if ('expectedCm' in r) lines.push(`         the chart says ${r.expectedCm.toFixed(1)} cm wider (garment chest / pi); the photo is ${r.gainCm.toFixed(1)} cm wider`);
  else lines.push(`         not measured: ${r.unmeasured}`);
  return lines;
}
