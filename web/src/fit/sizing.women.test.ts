import { describe, expect, it } from 'vitest';
import { EMPTY_PROFILE, estimate, parseProfile, sizingBody, type Profile } from '../body/profile';
import { BRAND_FIXTURES } from '../eval/brandFixtures';
import { brandItems } from '../eval/brandSweep';
import { fitCard } from './fitCard';
import { estimateSd, garmentFitsUpTo, labelFitsUpTo, pickSize, sizeAdvice } from './sizing';

const [brWomenTee, brMenTee, , , , imogen, sweatpants] = brandItems(BRAND_FIXTURES);
const woman = (p: Partial<Profile> = {}): Profile => ({ ...EMPTY_PROFILE, units: 'metric', sizing: 'women', heightCm: 165, weightKg: 60, ...p });

describe("women's body estimates", () => {
  it('estimate a smaller chest, a smaller waist and wider hips than a man of the same height and weight', () => {
    const w = estimate(165, 60, 'women');
    const m = estimate(165, 60, 'men');
    expect(w.chestCm).toBeLessThan(m.chestCm);
    expect(w.hipsCm).toBeGreaterThan(m.hipsCm);
    expect(w).toEqual({ chestCm: 88.3, waistCm: 78, hipsCm: 96.4, inseamCm: 79.8 });
  });

  it('keep the sizing in the saved profile; anything else reads as men', () => {
    expect(parseProfile({ sizing: 'women' }).sizing).toBe('women');
    expect(parseProfile({ sizing: 'kids' }).sizing).toBe('men');
    expect(parseProfile({}).sizing).toBe('men');
    expect(sizingBody(woman())!.sizing).toBe('women');
  });

  it("judge a borderline bust with the women's residual (4.3 cm), not the men's (3.2 cm)", () => {
    expect(estimateSd(sizingBody(woman())!).chestCm).toBe(4.3);
    expect(estimateSd(sizingBody({ ...woman(), sizing: 'men' })!).chestCm).toBe(3.2);
  });
});

describe("a women's chart (Banana Republic tee, bust ranges)", () => {
  it('picks by the typed bust and names the brand', () => {
    const a = sizeAdvice(brWomenTee, sizingBody(woman({ chestCm: 88 }))!)!;
    expect(a.size).toBe('S');
    expect(a.text).not.toContain('UNIQLO');
    const relaxed = sizeAdvice(brWomenTee, sizingBody(woman({ chestCm: 88 }))!, { pref: 'relaxed' })!;
    expect(relaxed.text).toContain("S by Banana Republic's chart");
  });

  it('a heavier woman never gets a smaller size', () => {
    let last = -1;
    for (let kg = 45; kg <= 110; kg += 5) {
      const at = brWomenTee.sizes.indexOf(pickSize(brWomenTee, sizingBody(woman({ weightKg: kg }))!)!.size);
      expect(at).toBeGreaterThanOrEqual(last);
      last = at;
    }
  });

  it("men's charts still read a man's chest", () => {
    expect(pickSize(brMenTee, sizingBody({ ...woman({ chestCm: 100 }), sizing: 'men' })!)!.size).toBe('M');
  });
});

describe('one-size pieces measured on the garment (Brandy Melville)', () => {
  it("a knit top fits as far as the brand's own label says (XS/S: a women's S bust, 89.5 cm), never past 30% stretch", () => {
    expect(garmentFitsUpTo(imogen, imogen.sizeChart!['XS/S'], 'chestCm')).toBe(89.5);
    expect(labelFitsUpTo(imogen, 'XS/S', 'chestCm')).toBe(89.5);
    expect(labelFitsUpTo({ ...imogen, gender: 'men' }, 'XS/S', 'chestCm')).toBe(94);
    expect(labelFitsUpTo(imogen, 'One Size', 'chestCm')).toBeUndefined();
    const tiny = { ...imogen, sizeChart: { 'XS/S': { garment: { chestCm: 60 } } } };
    expect(garmentFitsUpTo(tiny, tiny.sizeChart['XS/S'], 'chestCm')).toBe(78);
    const fits = sizeAdvice(imogen, sizingBody(woman({ chestCm: 88 }))!)!;
    expect(fits.fits).toBe(true);
    expect(fits.text).toBe('One size (XS/S): it fits you.');
    const small = sizeAdvice(imogen, sizingBody(woman({ chestCm: 92 }))!)!;
    expect(small.fits).toBe(false);
    expect(small.text).toBe('Runs small for you: one size (XS/S), 72 cm round the bust (stretches to about 89.5 cm); your bust is 92 cm.');
  });

  it('says "about" for an estimated bust', () => {
    expect(sizeAdvice(imogen, sizingBody(woman({ weightKg: 80 }))!)!.text).toContain('your bust is about');
  });

  it('an elastic waist (said to stretch) takes 20% more; the hips are judged on the garment too', () => {
    const spec = sweatpants.sizeChart!.S;
    expect(spec.stretches).toBe(true);
    expect(garmentFitsUpTo(sweatpants, spec, 'waistCm')).toBeCloseTo(85.2, 1);
    const a = sizeAdvice(sweatpants, sizingBody(woman({ waistCm: 70 }))!)!;
    expect(a.fits).toBe(true);
    expect(a.text).toBe('One size (S), made to stretch: it fits you.');
    expect(sizeAdvice(sweatpants, sizingBody(woman({ waistCm: 90 }))!)!.text).toContain('stretches to about 85 cm');
  });

  it("a woven garment needs room: its measurement minus the ease a body needs, whatever its label", () => {
    const woven = { ...imogen, fabric: 'woven' as const };
    expect(garmentFitsUpTo(woven, imogen.sizeChart!['XS/S'], 'chestCm')).toBe(66);
  });
});

describe("the fit card for a woman and for garment-only pieces", () => {
  it("says bust, with the women's estimate error, and how far a knit stretches", () => {
    const card = fitCard(imogen, ['XS/S'], sizingBody(woman())!, 'metric')!;
    expect(card.rows[0].label).toBe('Bust room');
    expect(card.rows[0].cells[0]).toEqual({ main: 'stretches 16.5 cm', sub: 'snug by design' });
    expect(fitCard(imogen, ['XS/S'], sizingBody(woman({ chestCm: 95 }))!, 'metric')!.rows[0].cells[0]).toEqual({ main: '23 cm tight', sub: 'stretches to 89.5 cm' });
    expect(card.notes).toContain('Room is against your estimated bust (±4 cm); measure it for exact numbers.');
  });

  it("a chart top shows the body bust range for a woman, chest for a man", () => {
    expect(fitCard(brWomenTee, ['S'], sizingBody(woman())!, 'metric')!.rows[0].cells[0].sub).toBe('body bust');
    expect(fitCard(brMenTee, ['M'], sizingBody({ ...woman(), sizing: 'men' })!, 'metric')!.rows[0].label).toBe('Chest room');
  });

  it('measured sweatpants show their waist: fits, stretches to fit, or snug', () => {
    const waist = (cm: number) => fitCard(sweatpants, ['S'], sizingBody(woman({ waistCm: cm }))!, 'metric')!.rows.find((r) => r.label === 'Waist')!.cells[0];
    expect(waist(68)).toEqual({ main: '71 cm', sub: 'fits your waist' });
    expect(waist(78)).toEqual({ main: '71 cm', sub: 'stretches to fit (to 85 cm)' });
    expect(waist(90)).toEqual({ main: '71 cm', sub: 'snug by 5 cm' });
  });
});
