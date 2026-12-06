import { describe, expect, it } from 'vitest';
import { sizingBody, EMPTY_PROFILE, type Profile } from '../body/profile';
import type { CatalogItem } from '../catalog/types';
import { BRAND_FIXTURES } from '../eval/brandFixtures';
import { brandItems } from '../eval/brandSweep';
import { fitCard } from './fitCard';
import { chartSizes, hemHeightCm, hemLengthCm, hemline, LENGTH_GRADE_CM, lengthFor, lengthMatchesName, sizeAdvice } from './sizing';

const dress = brandItems(BRAND_FIXTURES).find((i) => i.shape === 'dress') as CatalogItem;
const woman = (p: Partial<Profile> = {}) => sizingBody({ ...EMPTY_PROFILE, units: 'metric', sizing: 'women', heightCm: 165, weightKg: 60, ...p })!;

function bottom(shape: 'shorts' | 'skirt', chart: Record<string, { lengthCm?: number; inseamCm?: number }>): CatalogItem {
  const sizes = Object.keys(chart);
  return {
    id: `test:${shape}`,
    name: shape === 'shorts' ? 'Chino Shorts' : 'Pleated Skirt',
    price: 40,
    salePrice: null,
    slot: 'bottom',
    shape,
    fabric: 'twill',
    fit: 'regular',
    url: 'https://example.com',
    image: '',
    colors: [{ code: 'navy', name: 'Navy', hex: '#1f2a44', swatch: '' }],
    sizes,
    sizeChart: Object.fromEntries(
      sizes.map((s, i) => [s, { waistCm: 66 + 5 * i, hipsCm: 92 + 5 * i, body: { waistCm: [62 + 5 * i, 66 + 5 * i], hipsCm: [88 + 5 * i, 92 + 5 * i] }, garment: chart[s] }]),
    ),
  } as CatalogItem;
}

describe('where a dress, skirt or shorts end on the body', () => {
  it("reads the Banana Republic dress's measured length and grades the sizes around it", () => {
    expect(dress.fabric).not.toBe('denim');
    const known = chartSizes(dress).find((s) => hemLengthCm(dress, s)?.graded === false)!;
    expect(known).toBeDefined();
    const at = chartSizes(dress).indexOf(known);
    const next = chartSizes(dress)[at + 1];
    expect(hemLengthCm(dress, next)!.graded).toBe(true);
    expect(hemLengthCm(dress, next)!.cm).toBeCloseTo(hemLengthCm(dress, known)!.cm + LENGTH_GRADE_CM, 5);
  });

  it('a long dress lands lower on a shorter woman', () => {
    const size = chartSizes(dress).find((s) => hemLengthCm(dress, s)?.graded === false)!;
    const short = hemHeightCm(dress, size, woman({ heightCm: 155 }))!;
    const tall = hemHeightCm(dress, size, woman({ heightCm: 180 }))!;
    expect(short).toBeLessThan(tall);
    expect(['mid-calf', 'above the ankle', 'at the ankle', 'to the floor']).toContain(hemline(dress, size, woman({ heightCm: 155 })));
  });

  it('shorts: the garment inseam against the leg', () => {
    const shorts = bottom('shorts', { S: { inseamCm: 18 }, M: { inseamCm: 18 }, L: {} });
    const body = woman();
    expect(hemHeightCm(shorts, 'S', body)).toBeCloseTo(body.inseamCm - 18, 5);
    expect(hemline(shorts, 'S', body)).toBe('mid-thigh');
    expect(hemLengthCm(shorts, 'L')).toEqual({ cm: 18, graded: true });
    expect(hemline(bottom('shorts', { S: { inseamCm: 25 } }), 'S', body)).toBe('above the knee');
    expect(hemline(bottom('shorts', { S: { inseamCm: 33 } }), 'S', body)).toBe('at the knee');
  });

  it('skirts: from the waist; a mini, a knee-length and a maxi', () => {
    const body = woman();
    expect(hemline(bottom('skirt', { S: { lengthCm: 26 } }), 'S', body)).toBe('upper thigh');
    expect(hemline(bottom('skirt', { S: { lengthCm: 38 } }), 'S', body)).toBe('mid-thigh');
    expect(hemline(bottom('skirt', { S: { lengthCm: 55 } }), 'S', body)).toBe('at the knee');
    expect(hemline(bottom('skirt', { S: { lengthCm: 95 } }), 'S', body)).toMatch(/ankle|floor/);
  });

  it('no length class for the photo prompt (the hemline row says it instead), none for a chart without lengths', () => {
    const skirt = bottom('skirt', { S: { lengthCm: 55 } });
    expect(lengthFor(skirt, 'S', woman())).toBeUndefined();
    expect(hemline(bottom('skirt', { S: {} }), 'S', woman())).toBeNull();
  });

  it('the fit card says where the hem lands, "about" when the size was graded', () => {
    const body = woman();
    const advice = sizeAdvice(dress, body)!;
    expect(advice).not.toBeNull();
    const sizes = chartSizes(dress).slice(0, 2);
    const card = fitCard(dress, sizes, body, 'metric')!;
    const labels = card.rows.map((r) => r.label);
    expect(labels).toContain('Length');
    const length = card.rows.find((r) => r.label === 'Length')!;
    expect(length.cells.every((c) => /thigh|knee|calf|ankle|floor/.test(JSON.stringify(c)))).toBe(true);
    const graded = chartSizes(dress).filter((s: string) => hemLengthCm(dress, s)?.graded);
    if (graded.some((s: string) => sizes.includes(s))) expect(length.cells.some((c) => /about/.test(JSON.stringify(c)))).toBe(true);
    const skirtCard = fitCard(bottom('skirt', { S: { lengthCm: 55 }, M: { lengthCm: 57 } }), ['S', 'M'], body, 'metric');
    expect(skirtCard!.rows.find((r) => r.label === 'Length')!.cells[0].sub).toMatch(/knee/);
    const shortsCard = fitCard(bottom('shorts', { S: { inseamCm: 18 }, M: { inseamCm: 18 } }), ['S', 'M'], body, 'metric');
    expect(shortsCard!.rows.find((r) => r.label === 'Inseam')!.cells[0].sub).toMatch(/thigh/);
  });
});

describe('a length that contradicts the name', () => {
  it('is not used: a "midi" skirt listed at 32 cm (Brandy Melville writes some lengths wrong)', () => {
    expect(lengthMatchesName({ name: 'Sephira Midi Skirt', shape: 'skirt' }, 32)).toBe(false);
    expect(lengthMatchesName({ name: 'Sephira Midi Skirt', shape: 'skirt' }, 72)).toBe(true);
    expect(lengthMatchesName({ name: 'Stretch-Cotton Mini Dress', shape: 'dress' }, 90)).toBe(true);
    expect(lengthMatchesName({ name: 'Crochet Maxi Dress', shape: 'dress' }, 90)).toBe(false);
    expect(lengthMatchesName({ name: 'Dana Skirt', shape: 'skirt' }, 30)).toBe(true);
    expect(lengthMatchesName({ name: 'Mini Midi Skirt', shape: 'skirt' }, 30)).toBe(true);
    const wrong = { ...bottom('skirt', { S: { lengthCm: 32 } }), name: 'Sephira Midi Skirt' };
    expect(hemLengthCm(wrong, 'S')).toBeNull();
    expect(hemline(wrong, 'S', woman())).toBeNull();
  });
});
