import { describe, expect, it } from 'vitest';
import type { BodySpec } from '@api/look';
import catalog from '../../public/catalog.json';
import { parseCatalog, type CatalogItem } from '../catalog/types';
import type { SizingBody, SlotPrefs } from '../body/profile';
import { chartSizes, easeFor, fitSummary, formatSize, lengthFor, pickSize, recommendSize, shortSize, sizeAdvice, sizeDelta, sizeList, sizePair } from './sizing';

const items = parseCatalog(catalog);
const item = (id: string): CatalogItem => {
  const found = items.find((i) => i.id === id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
};
const CALEB: BodySpec = { heightCm: 178, weightKg: 65, chestCm: 92, waistCm: 75, hipsCm: 90, inseamCm: 84 };

describe('recommendSize', () => {
  it('picks the smallest size whose body range covers the shopper', () => {
    expect(recommendSize(item('E453754-000'), CALEB)).toBe('S');
    expect(recommendSize(item('E453754-000'), { ...CALEB, chestCm: 97 })).toBe('M');
    expect(recommendSize(item('E475598-000'), CALEB)).toBe('S');
    expect(recommendSize(item('E450251-000'), CALEB)).toBe('30inch');
  });

  it("judges a top's typed waist by the garment's room there, not the body chart's waist column", () => {
    expect(recommendSize(item('E422992-000'), CALEB)).toBe('S');
    expect(recommendSize(item('E422992-000'), { ...CALEB, waistCm: 80 })).toBe('S');
    expect(recommendSize(item('E422992-000'), { ...CALEB, waistCm: 97 })).toBe('M');
  });

  it("keeps the body chart's waist range for a top without garment numbers", () => {
    const crew = item('E422992-000');
    const noGarment: CatalogItem = {
      ...crew,
      sizeChart: Object.fromEntries(Object.entries(crew.sizeChart!).map(([s, spec]) => [s, { ...spec, garment: undefined }])),
    };
    expect(recommendSize(noGarment, { ...CALEB, waistCm: 80 })).toBe('M');
  });

  it('sizes tops on chest when the waist is only estimated', () => {
    const estimatedWaist = { ...CALEB, waistCm: 97, measured: { chestCm: true, waistCm: false, hipsCm: false, inseamCm: false } };
    expect(recommendSize(item('E422992-000'), estimatedWaist)).toBe('S');
    expect(recommendSize(item('E422992-000'), { ...estimatedWaist, measured: { ...estimatedWaist.measured, waistCm: true } })).toBe('M');
  });

  it('says so, and renders it tight, when no size is made for this body', () => {
    const big = { ...CALEB, waistCm: 109.5, hipsCm: 113 };
    const advice = sizeAdvice(item('E482868-000'), big);
    expect(advice).toMatchObject({ size: '40inch', fits: false, compare: null });
    expect(advice!.text).toMatch(/^Runs small for you: even the largest size \(40" waist\)/);
    expect(easeFor(item('E482868-000'), '40inch', big)).toBe('close');
  });

  it('falls back to the largest size for a body above the chart, and to null without a chart', () => {
    expect(recommendSize(item('E453754-000'), { ...CALEB, chestCm: 150 })).toBe('3XL');
    expect(recommendSize({ ...item('E453754-000'), sizeChart: null }, CALEB)).toBeNull();
  });
});

describe('ease and length on this body', () => {
  it('reads ease from garment minus body circumference', () => {
    const milano = item('E453754-000');
    expect(easeFor(milano, 'XS', CALEB)).toBe('close');
    expect(easeFor(milano, 'S', CALEB)).toBe('regular');
    expect(easeFor(milano, 'M', CALEB)).toBe('relaxed');
    expect(easeFor(milano, 'XL', CALEB)).toBe('oversized');
    expect(easeFor(item('E450251-000'), '30inch', CALEB)).toBe('close');
    expect(easeFor(item('E482868-000'), '30inch', CALEB)).toBe('relaxed');
  });

  it('steps from the recommended size when the chart has no garment numbers', () => {
    const bare = { ...item('E453754-000') };
    bare.sizeChart = Object.fromEntries(Object.entries(bare.sizeChart!).map(([k, v]) => [k, { ...v, garment: undefined }]));
    expect(easeFor(bare, 'S', CALEB)).toBe('regular');
    expect(easeFor(bare, 'XS', CALEB)).toBe('close');
    expect(easeFor(bare, 'L', CALEB)).toBe('oversized');
  });

  it('tells a cropped top and ankle pants from regular lengths', () => {
    expect(lengthFor(item('E487962-000'), 'S', CALEB)).toBe('cropped');
    expect(lengthFor(item('E422992-000'), 'S', CALEB)).toBe('regular');
    expect(lengthFor(item('E422992-000'), 'XL', CALEB)).toBe('long');
    expect(lengthFor(item('E475598-000'), 'S', CALEB)).toBe('ankle');
    expect(lengthFor(item('E482868-000'), '30inch', CALEB)).toBe('full');
    expect(lengthFor(item('E450251-000'), '30inch', CALEB)).toBe('long');
    expect(lengthFor(item('E475598-000'), 'S', { ...CALEB, inseamCm: 95 })).toBe('cropped');
  });
});

describe('labels', () => {
  it('advises in plain words', () => {
    expect(sizeAdvice(item('E453754-000'), CALEB)).toEqual({
      size: 'S',
      chart: 'S',
      compare: 'M',
      fits: true,
      reason: 'chart',
      text: "You're an S; M if you want it roomier.",
    });
    expect(sizeAdvice(item('E450251-000'), CALEB)?.text).toBe('You\'re a 30" waist; 31" if you want it roomier.');
    expect(sizeAdvice(item('E450543-000'), CALEB)?.fits).toBe(true);
  });

  it('formats inch sizes and fit summaries', () => {
    expect(formatSize('31inch')).toBe('31"');
    expect(formatSize('M')).toBe('M');
    expect(shortSize('31inch')).toBe('31');
    expect(fitSummary('regular', 'ankle')).toBe('Regular fit, ankle length on you');
    expect(fitSummary(undefined, 'regular')).toBe('Hip length on you');
    expect(fitSummary(undefined, undefined)).toBeNull();
  });

  it('lists only sizes with a chart row, in UNIQLO order', () => {
    expect(chartSizes(item('E453754-000'))).toEqual(['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL']);
    expect(chartSizes({ ...item('E453754-000'), sizes: 'XS-XL' })).toEqual([]);
  });
});

describe('fit preferences', () => {
  const MILANO = 'E453754-000';
  const pref = (p: SlotPrefs['pref'], extra: Partial<SlotPrefs> = {}): SlotPrefs => ({ pref: p, ...extra });

  it('keeps the chart size for a regular fit', () => {
    expect(pickSize(item(MILANO), CALEB, pref('regular'))).toEqual({ size: 'S', chart: 'S', fits: true, reason: 'chart' });
    expect(sizeAdvice(item(MILANO), CALEB, pref('regular'))?.text).toBe("You're an S; M if you want it roomier.");
  });

  it('sizes up until the garment reads relaxed', () => {
    const advice = sizeAdvice(item(MILANO), CALEB, pref('relaxed'));
    expect(advice).toMatchObject({ size: 'M', chart: 'S', reason: 'relaxed', compare: 'S' });
    expect(advice?.text).toBe("M for the relaxed fit you like; S by UNIQLO's chart.");
    expect(pickSize(item('E482868-000'), CALEB, pref('relaxed'))?.size).toBe(recommendSize(item('E482868-000'), CALEB));
  });

  it('sizes down for a close fit only when the smaller size is nearly made for this body', () => {
    expect(pickSize(item(MILANO), CALEB, pref('close'))?.size).toBe('S');
    expect(sizeAdvice(item(MILANO), CALEB, pref('close'))?.text).toBe("You're an S; a size down would be too small.");
    const between: SizingBody = { ...CALEB, chestCm: 89 };
    expect(sizeAdvice(item(MILANO), between, pref('close'))).toMatchObject({ size: 'XS', chart: 'S', reason: 'close', compare: 'S' });
  });

  it('matches a garment of their own that fits well, by chest then length', () => {
    const tee = pref('regular', { chestCm: 106, lengthCm: 69 });
    expect(sizeAdvice(item('E422992-000'), CALEB, tee)).toMatchObject({ size: 'S', reason: 'reference', text: "You're an S, the closest to the top you measured." });
    expect(sizeAdvice(item(MILANO), CALEB, tee)).toMatchObject({ size: 'M', chart: 'S', text: "M is the closest to the top you measured; S by UNIQLO's chart." });
    expect(pickSize(item(MILANO), CALEB, { ...tee, pref: 'close' })?.size).toBe('M');
    expect(sizeAdvice(item('E475598-000'), CALEB, pref('regular', { hipsCm: 100 }))?.text).toBe("You're an S, the closest to the pants you measured.");
  });

  it('ignores a measured garment far outside every size (measured all the way round, not flat)', () => {
    const absurd = pickSize(item('E422992-000'), CALEB, pref('regular', { chestCm: 177.8 }));
    expect(absurd).toMatchObject({ size: 'S', reason: 'chart' });
    expect(pickSize(item('E422992-000'), CALEB, pref('regular', { chestCm: 106 }))?.reason).toBe('reference');
  });

  it('ignores preferences when no size is made for this body', () => {
    const big = { ...CALEB, waistCm: 109.5, hipsCm: 113 };
    expect(pickSize(item('E482868-000'), big, pref('relaxed'))).toMatchObject({ size: '40inch', fits: false, reason: 'chart' });
  });
});

describe('size comparison', () => {
  it('compares a hand-picked size with the pick, and the pick with the next size', () => {
    const advice = sizeAdvice(item('E453754-000'), CALEB)!;
    expect(sizePair(undefined, advice)).toEqual({ size: 'S', compare: 'M' });
    expect(sizePair('L', advice)).toEqual({ size: 'L', compare: 'S' });
    const largest = sizeAdvice(item('E453754-000'), { ...CALEB, chestCm: 133 })!;
    expect(sizePair(undefined, largest)?.compare).toBe('XXL');
    expect(sizePair(undefined, null)).toBeNull();
  });

  it('gives the garment differences a comparison photo must show', () => {
    expect(sizeDelta(item('E453754-000'), 'S', 'M')).toEqual({ chestCm: 6, lengthCm: 3 });
    expect(sizeDelta(item('E475598-000'), 'M', 'S')).toEqual({ hipsCm: -6, inseamCm: -2 });
    expect(sizeDelta(item('E475598-000'), 'S', 'nope')).toBeUndefined();
  });
});

describe('borderline sizes from estimates', () => {
  const estimated = (b: BodySpec): SizingBody => ({ ...b, measured: { chestCm: false, waistCm: false, hipsCm: false, inseamCm: false } });

  it('says when an estimated chest sits near a size boundary, and compares with the other likely size', () => {
    const advice = sizeAdvice(item('E453754-000'), estimated({ ...CALEB, chestCm: 95 }))!;
    expect(advice.borderline).toEqual({ measure: 'chestCm', label: 'chest', sizes: ['S', 'M'] });
    expect(advice.text).toBe('Between S and M: your chest is estimated. Likely an S; measure your chest to be sure.');
    expect(advice.compare).toBe('M');
  });

  it('stays quiet when the estimate is safely inside one size, when typed in, or when a measured garment decides', () => {
    expect(sizeAdvice(item('E453754-000'), estimated({ ...CALEB, chestCm: 92 }))!.borderline).toBeUndefined();
    expect(sizeAdvice(item('E453754-000'), { ...CALEB, chestCm: 95, measured: { chestCm: true } })!.borderline).toBeUndefined();
    expect(sizeAdvice(item('E453754-000'), estimated({ ...CALEB, chestCm: 95 }), { pref: 'regular', chestCm: 106 })!.borderline).toBeUndefined();
  });

  it('lists inch sizes once with "waist"', () => {
    expect(sizeList(['29inch', '30inch', '31inch'])).toBe('29", 30" and 31" waist');
    expect(sizeList(['S', 'M'])).toBe('S and M');
    expect(sizeList(['28inch', '29inch', '30inch', '31inch', '32inch'])).toBe('28"–32" waist');
    const chinos = sizeAdvice(item('E450251-000'), estimated(CALEB))!;
    expect(chinos.borderline?.measure).toBe('waistCm');
    expect(chinos.text).toBe('Anywhere from 28" waist to 32" waist: your waist is estimated. Likely a 30" waist; measure your waist to be sure.');
  });
});
