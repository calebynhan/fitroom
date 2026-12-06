import { describe, expect, it } from 'vitest';
import catalog from '../../public/catalog.json';
import { ESTIMATE_SD, EMPTY_PROFILE, fitPrefs, sizingBody, type Profile, type Sizing } from '../body/profile';
import { parseCatalog, type CatalogItem } from '../catalog/types';
import { BRAND_FIXTURES } from '../eval/brandFixtures';
import { brandItems } from '../eval/brandSweep';
import { fitCard } from './fitCard';
import { chartSizes, pickSize, sizeAdvice, topWaistRoomCm, WAIST_MIN_ROOM_CM } from './sizing';

const catalogItems = parseCatalog(catalog);
const brands = brandItems(BRAND_FIXTURES);

function grid(sizing: Sizing, from: number, to: number): Profile[] {
  const out: Profile[] = [];
  for (let h = from; h <= to; h += 5) for (let bmi = 17; bmi <= 35; bmi += 2) out.push({ ...EMPTY_PROFILE, sizing, heightCm: h, weightKg: Math.max(40, Math.round(bmi * (h / 100) ** 2)) });
  return out;
}

const POPULATIONS: [string, CatalogItem[], Profile[]][] = [
  ["men, 155-200 cm, BMI 17-35: UNIQLO and the brands' men's pieces", [...catalogItems, ...brands.filter((i) => i.gender !== 'women')], grid('men', 155, 200)],
  ["women, 145-185 cm, BMI 17-35: the brands' women's pieces and UNIQLO", [...brands.filter((i) => i.gender === 'women'), ...catalogItems], grid('women', 145, 185)],
];

describe.each(POPULATIONS)('size pick across a population: %s', (_name, items, bodies) => {
  const SD = ESTIMATE_SD[bodies[0].sizing];

  it('always gives an answer and a fit card without NaN or blanks', () => {
    for (const item of items) {
      expect(chartSizes(item).length, item.name).toBeGreaterThan(0);
      for (const p of bodies) {
        const body = sizingBody(p)!;
        const advice = sizeAdvice(item, body, fitPrefs(p)[item.slot]);
        expect(advice, `${item.name} ${p.heightCm}/${p.weightKg}`).not.toBeNull();
        const card = fitCard(item, advice!.compare ? [advice!.size, advice!.compare] : [advice!.size], body, 'metric')!;
        for (const row of card.rows) for (const c of row.cells) expect(`${c.main} ${c.sub ?? ''}`, item.name).not.toMatch(/NaN|undefined|Infinity|—/);
      }
    }
  });

  it('never gives a heavier body a smaller size', () => {
    for (const item of items) {
      const sizes = chartSizes(item);
      for (const p of bodies) {
        const light = pickSize(item, sizingBody(p)!)!;
        const heavy = pickSize(item, sizingBody({ ...p, weightKg: Math.min(180, (p.weightKg ?? 0) + 10) })!)!;
        expect(sizes.indexOf(heavy.size), `${item.name} ${p.heightCm}/${p.weightKg}`).toBeGreaterThanOrEqual(sizes.indexOf(light.size));
      }
    }
  });

  it('orders preferences: close <= regular <= relaxed', () => {
    for (const item of items) {
      const sizes = chartSizes(item);
      for (const p of bodies) {
        const at = (pref: 'close' | 'regular' | 'relaxed') => sizes.indexOf(pickSize(item, sizingBody(p)!, { pref })!.size);
        expect(at('close'), item.name).toBeLessThanOrEqual(at('regular'));
        expect(at('regular'), item.name).toBeLessThanOrEqual(at('relaxed'));
      }
    }
  });

  it('never calls a size tight when the body is inside its range', () => {
    let stretch = 0;
    for (const item of items) {
      for (const p of bodies) {
        const body = sizingBody(p)!;
        const pick = pickSize(item, body)!;
        if (!pick.fits) continue;
        const card = fitCard(item, [pick.size], body, 'metric')!;
        const room = card.rows[item.slot === 'top' ? 0 : 1]?.cells[0];
        expect(room?.main ?? '', `${item.name} ${p.heightCm}/${p.weightKg} ${pick.size}`).not.toMatch(/tight/);
        if (room?.main.startsWith('stretches')) stretch += 1;
      }
    }
    expect(stretch).toBeGreaterThan(0);
  });

  it('labels every size that rests on an estimate near a boundary, and only those', () => {
    let flips = 0;
    let labelled = 0;
    for (const item of items) {
      const measure = item.slot === 'top' ? 'chestCm' : 'waistCm';
      for (const p of bodies) {
        for (const pref of ['close', 'regular', 'relaxed'] as const) {
          const body = sizingBody(p)!;
          const prefs = { pref };
          const advice = sizeAdvice(item, body, prefs)!;
          if (!advice.fits) continue;
          const shifted = [-SD[measure], SD[measure]].map((d) => pickSize(item, { ...body, [measure]: body[measure] + d }, prefs));
          const flipped = shifted.some((o) => o?.fits && o.size !== advice.size);
          if (flipped) flips += 1;
          expect(Boolean(advice.borderline), `${item.name} ${p.heightCm}/${p.weightKg} ${pref}`).toBe(flipped);
          if (advice.borderline) {
            labelled += 1;
            expect(advice.text).toMatch(/^(Between|Anywhere from) .+ is estimated/);
            expect(advice.borderline.sizes).toContain(advice.size);
          }
          const typed = sizingBody({ ...p, [measure]: body[measure] })!;
          expect(sizeAdvice(item, typed, prefs)!.borderline).toBeUndefined();
        }
      }
    }
    expect(flips).toBeGreaterThan(0);
    expect(labelled).toBe(flips);
  });

  it("sizes a top up for a typed waist only as far as the garment needs (docs/accuracy-research.md, S2)", () => {
    let raised = 0;
    const garmentChest = (i: CatalogItem) => Object.values(i.sizeChart ?? {}).every((spec) => typeof spec.garment?.chestCm === 'number');
    for (const item of items.filter((i) => i.slot === 'top' && garmentChest(i))) {
      const sizes = chartSizes(item);
      for (const p of bodies) {
        const est = sizingBody(p)!;
        for (const extra of [0, 10, 20]) {
          const body = { ...est, waistCm: est.waistCm + extra, measured: { chestCm: true, waistCm: true, hipsCm: true, inseamCm: true } };
          const chestOnly = pickSize(item, { ...body, measured: { ...body.measured, waistCm: false } })!;
          const pick = pickSize(item, body)!;
          if (!pick.fits) continue;
          const i = sizes.indexOf(pick.size);
          if (i > sizes.indexOf(chestOnly.size)) {
            raised += 1;
            expect(topWaistRoomCm(item, item.sizeChart![pick.size], body)!, item.name).toBeGreaterThanOrEqual(WAIST_MIN_ROOM_CM);
            expect(topWaistRoomCm(item, item.sizeChart![sizes[i - 1]], body)!, item.name).toBeLessThan(WAIST_MIN_ROOM_CM);
          }
        }
      }
    }
    expect(raised).toBeGreaterThan(0);
  });
});
