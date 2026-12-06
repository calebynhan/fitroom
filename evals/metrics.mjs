import { summarizeVitest } from './compare.mjs';

const LOCK_TESTS = /web\/src\/(tryon\/(hemLock|sleeveLock|widthLock|hemShown|hemlineLock)|eval\/hemlineScene)\.test\.ts$/;
const web = (d) => summarizeVitest(d.webTests);
const locks = (d) => summarizeVitest(d.webTests, (name) => LOCK_TESTS.test(name));
const root = (d) => summarizeVitest(d.rootTests);
const sizing = (d) => d.measure.sizing;
const brands = (d) => d.measure.brands;
const photo = (d) => d.measure.photo;
const standing = (d) => d.measure.standing;
const setAt = (r, part) => [r?.pick, r?.up].filter((s) => (part === 'sides' ? s?.sidesCm !== null && s?.sidesCm !== undefined : s?.[part])).length;

const TESTS = 'Unit tests (vitest)';
const SWEEP = "Sizing sweep: every catalog item x the audit's 100 bodies, shipped pickSize / sizeAdvice / fitCard";
const BRANDS = 'Brand sweep: saved Banana Republic + Brandy Melville pages x 100 women and 100 men from ANSUR II';
const PHOTO = 'Try-on fixture, seated: metrics.ts scoreTryOn on e2e/fixtures (person.png -> space-result.jpg)';
const STANDING = 'Try-on fixture, standing: the real top pass (person-standing.png -> space-result-standing.jpg)';
const WIDTH = 'Width lock on a drawn standing photo, sides visible (web/src/eval/widthScene.ts)';
const HEMLINE = 'Hemline lock on a drawn standing photo: a dress, a skirt and shorts, a size longer and shorter (web/src/eval/hemlineScene.ts)';
const PRESET = "Own top set to one length before the top pass: the standing photo's own tee warped to 4 lengths (web/src/eval/presetScene.ts)";
const CAPS = 'Capabilities (recorded, allowed to fail)';
const count = (id, group, label, value) => ({ id, group, label, kind: 'gate', better: 'lower', must: 0, value });

export const METRICS = [
  count('tests.web.failed', TESTS, 'web: failed (or did not load)', (d) => web(d).failed),
  { id: 'tests.web.passed', group: TESTS, label: 'web: passed', kind: 'gate', better: 'higher', value: (d) => web(d).passed },
  count('tests.locks.failed', TESTS, 'hem, sleeve, width + hemline lock (hemLock, sleeveLock, widthLock, hemShown, hemlineLock, hemlineScene): failed', (d) => locks(d).failed),
  { id: 'tests.locks.passed', group: TESTS, label: 'hem, sleeve, width + hemline lock: passed', kind: 'gate', better: 'higher', value: (d) => locks(d).passed },
  count('tests.root.failed', TESTS, 'api + scripts + evals: failed (or did not load)', (d) => root(d).failed),
  { id: 'tests.root.passed', group: TESTS, label: 'api + scripts + evals: passed', kind: 'gate', better: 'higher', value: (d) => root(d).passed },

  { id: 'sizing.cases', group: SWEEP, label: 'item x body cases checked', kind: 'gate', better: 'higher', value: (d) => sizing(d).cases },
  count('sizing.noAnswer', SWEEP, 'no size, or no fit card', (d) => sizing(d).noAnswer),
  count('sizing.badCells', SWEEP, 'fit card cells with NaN, undefined or a dash', (d) => sizing(d).badCells),
  count('sizing.heavierSmaller', SWEEP, 'monotonic: 10 kg heavier got a smaller size', (d) => sizing(d).heavierSmaller),
  count('sizing.prefOrder', SWEEP, 'ordered: Close <= Regular <= Relaxed broken', (d) => sizing(d).prefOrder),
  count('sizing.tightInRange', SWEEP, '"tight" with the body inside the size\'s range', (d) => sizing(d).tightInRange),
  count('sizing.mislabelled', SWEEP, '"Between S and M" wrong, missing, or on a typed number', (d) => sizing(d).mislabelled),
  { id: 'sizing.flipRate.tops', group: SWEEP, label: 'a 1-SD error in the estimated chest changes the top size', kind: 'info', format: 'percent', value: (d) => sizing(d).flipRate.tops },
  { id: 'sizing.flipRate.pants', group: SWEEP, label: 'a 1-SD error in the estimated waist changes the pants size', kind: 'info', format: 'percent', value: (d) => sizing(d).flipRate.pants },

  { id: 'brands.cases', group: BRANDS, label: 'item x person cases checked', kind: 'gate', better: 'higher', value: (d) => brands(d).women.cases + brands(d).men.cases },
  count('brands.noAnswer', BRANDS, 'no size, or no fit card', (d) => brands(d).women.noAnswer + brands(d).men.noAnswer),
  count('brands.badCells', BRANDS, 'fit card cells with NaN, undefined or a dash', (d) => brands(d).women.badCells + brands(d).men.badCells),
  count('brands.heavierSmaller', BRANDS, 'monotonic: 10 kg heavier got a smaller size', (d) => brands(d).women.heavierSmaller + brands(d).men.heavierSmaller),
  { id: 'brands.women.agree', group: BRANDS, label: "women, height + weight: the size their measured bust (pants: waist, hips) gets", kind: 'gate', better: 'higher', format: 'percent', tolerance: 0.005, value: (d) => brands(d).women.agree },
  { id: 'brands.women.agreeMenEstimate', group: BRANDS, label: "the same with men's estimates (what women got before)", kind: 'info', format: 'percent', value: (d) => brands(d).women.agreeOtherSex },
  { id: 'brands.men.agree', group: BRANDS, label: 'men, height + weight: the size their measured chest (pants: waist, hips) gets', kind: 'gate', better: 'higher', format: 'percent', tolerance: 0.005, value: (d) => brands(d).men.agree },
  { id: 'brands.oneSizeFits', group: BRANDS, label: 'one-size pieces said to fit, of the 100 women measured', kind: 'info', format: 'percent', value: (d) => brands(d).oneSizeFits },

  { id: 'tryon.identityDrift', group: PHOTO, label: 'identity drift above the top (mean RGB diff; 0-3 untouched)', kind: 'gate', better: 'lower', tolerance: 0.1, digits: 2, value: (d) => photo(d).top.aboveGarment },
  { id: 'tryon.topColourDE', group: PHOTO, label: 'top colour dE vs UNIQLO swatch (Crew Neck T, Black)', kind: 'gate', better: 'lower', tolerance: 0.1, digits: 2, value: (d) => photo(d).top.colourDE },
  { id: 'tryon.bottomColourDE', group: PHOTO, label: 'bottoms colour dE vs swatch (beige over beige: reads folds)', kind: 'info', digits: 2, value: (d) => photo(d).bottom?.colourDE ?? null },
  { id: 'tryon.landmarks', group: PHOTO, label: 'pose landmarks found (1 = yes; without, the hem lock never runs)', kind: 'gate', better: 'higher', must: 1, value: (d) => (photo(d).landmarks ? 1 : 0) },
  count('tryon.pageErrors', PHOTO, 'console errors and exceptions on the eval page', (d) => d.measure.page.consoleErrors.filter((e) => !e.ignored).length + d.measure.page.pageErrors.length),

  { id: 'standing.identityDrift', group: STANDING, label: 'identity drift above the top (mean RGB diff; 0-3 untouched)', kind: 'gate', better: 'lower', tolerance: 0.1, digits: 2, value: (d) => standing(d).top.aboveGarment },
  { id: 'standing.topColourDE', group: STANDING, label: 'top colour dE vs UNIQLO swatch (Crew Neck T, Black)', kind: 'gate', better: 'lower', tolerance: 0.1, digits: 2, value: (d) => standing(d).top.colourDE },
  { id: 'standing.landmarks', group: STANDING, label: 'pose landmarks found (1 = yes)', kind: 'gate', better: 'higher', must: 1, value: (d) => (standing(d).landmarks ? 1 : 0) },
  { id: 'standing.hemLocked', group: STANDING, label: 'hem locked to the size, of 2 sizes (the pick and a size up)', kind: 'gate', better: 'higher', value: (d) => setAt(standing(d).roomier, 'hem') },
  { id: 'standing.sleevesLocked', group: STANDING, label: 'short sleeves locked to the size, of 2 sizes', kind: 'gate', better: 'higher', value: (d) => setAt(standing(d).roomier, 'sleeves') },

  { id: 'width.drawn.sideErrorCm', group: WIDTH, label: "a side's distance from where the lock planned it (cm, S and L)", kind: 'gate', better: 'lower', tolerance: 0.05, digits: 2, value: (d) => photo(d)?.drawn?.sideErrorCm ?? null },
  count('width.drawn.strayPixels', WIDTH, 'pixels changed off the tee and the wall beside it (arms, hands, head)', (d) => photo(d)?.drawn?.strayPixels ?? null),
  { id: 'width.drawn.movedUpCm', group: WIDTH, label: 'a size up (M -> L): each side moves out (cm; chart: 0.9 x 8 / 4 = 1.8)', kind: 'info', digits: 1, value: (d) => photo(d)?.drawn?.movedCm.up ?? null },

  { id: 'hemline.drawn.locked', group: HEMLINE, label: 'hems locked, of 9 (3 shapes x longer, shorter over bare legs, shorter over covered legs)', kind: 'gate', better: 'higher', value: (d) => photo(d)?.hemline?.locked ?? null },
  { id: 'hemline.drawn.errorCm', group: HEMLINE, label: "the locked hem's distance from where the size ends (cm, worst of 9)", kind: 'gate', better: 'lower', tolerance: 0.05, digits: 2, value: (d) => photo(d)?.hemline?.errorCm ?? null },
  count('hemline.drawn.strayPixels', HEMLINE, 'pixels changed off the garment and the legs', (d) => photo(d)?.hemline?.strayPixels ?? null),

  { id: 'preset.settled', group: PRESET, label: 'own top lengths that end within 1.5 cm of the neutral row, of 4', kind: 'gate', better: 'higher', value: (d) => standing(d)?.preset?.settled ?? null },
  { id: 'preset.readErrorCm', group: PRESET, label: "own hem read vs where it was put (cm, worst of 4)", kind: 'gate', better: 'lower', tolerance: 0.05, digits: 2, value: (d) => standing(d)?.preset?.readErrorCm ?? null },
  { id: 'preset.spreadCm', group: PRESET, label: 'own hem rows after the preset, highest to lowest (cm; the drawn hem followed the own hem at 0.65 as photographed, 0.11 after: our server, N16)', kind: 'gate', better: 'lower', tolerance: 0.05, digits: 2, value: (d) => standing(d)?.preset?.spreadCm ?? null },

  { id: 'capability.sizeUpRoomier', group: CAPS, label: 'size up looks roomier: photo width gain / chart gain', kind: 'capability', better: 'higher', target: 0.5, digits: 2, value: (d) => photo(d).roomier.ratio ?? null },
  { id: 'capability.sizeUpRoomier.drawn', group: CAPS, label: 'size up looks roomier, drawn standing photo (sides visible)', kind: 'capability', better: 'higher', target: 0.5, digits: 2, value: (d) => photo(d)?.drawn?.roomier.ratio ?? null },
  { id: 'capability.sizeUpRoomier.standing', group: CAPS, label: 'size up looks roomier, real standing try-on', kind: 'capability', better: 'higher', target: 0.5, digits: 2, value: (d) => standing(d)?.roomier.ratio ?? null },
  { id: 'capability.widthLock.standing', group: CAPS, label: 'width lock sets the sides, real standing try-on (of 2 sizes)', kind: 'capability', better: 'higher', target: 2, value: (d) => (standing(d)?.roomier ? setAt(standing(d).roomier, 'sides') : null) },
];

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

const at = (s) => (s ? `${s.size} ${s.widthCm === null ? 'unread' : `${s.widthCm.toFixed(1)} cm`} (${s.lock})` : '?');

function roomierLines(name, r) {
  if (!r) return [];
  const pad = ' '.repeat(name.length + 2);
  const lines = [`${name}: chest width in the photo ${at(r.pick)} -> ${at(r.up)}`];
  if ('expectedCm' in r) lines.push(`${pad}the chart says ${r.expectedCm.toFixed(1)} cm wider (garment chest / pi); the photo is ${r.gainCm.toFixed(1)} cm wider`);
  else lines.push(`${pad}not measured: ${r.unmeasured}`);
  return lines;
}

export function notes(data) {
  const lines = [...roomierLines('size up, seated', photo(data)?.roomier), ...roomierLines('size up, standing', standing(data)?.roomier)];
  const drawn = photo(data)?.drawn;
  if (drawn) lines.push(`drawn standing photo: chest ${drawn.roomier.gainCm.toFixed(1)} cm wider at L than M (chart / pi: ${drawn.roomier.expectedCm.toFixed(1)}); sides moved ${drawn.movedCm.up} cm (L), ${drawn.movedCm.down} cm (S)`);
  return lines;
}
