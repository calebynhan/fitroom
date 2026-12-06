import { describe, expect, it } from 'vitest';
import sample from './ansurSample.json';
import { BRAND_FIXTURES } from './brandFixtures';
import { ansurProfiles, brandItems, brandSweep } from './brandSweep';

const items = brandItems(BRAND_FIXTURES);

describe('brand sweep', () => {
  it("builds the saved brand pages into catalog items: women's and men's, one-size and charted", () => {
    expect(items.map((i) => [i.brand, i.gender, i.shape, i.sizes.length])).toEqual([
      ['Banana Republic', 'women', 'tee', 7],
      ['Banana Republic', 'men', 'tee', 6],
      ['Banana Republic', 'men', 'sweater', 6],
      ['Banana Republic', 'men', 'pants', expect.any(Number)],
      ['Banana Republic', 'women', 'dress', expect.any(Number)],
      ['Brandy Melville', 'women', 'sweater', 1],
      ['Brandy Melville', 'women', 'pants', 1],
      ['Brandy Melville', 'women', 'tank', 1],
    ]);
  });

  it('takes 100 women and 100 men from ANSUR II with every measurement', () => {
    for (const sex of ['women', 'men'] as const) {
      const people = ansurProfiles(sample, sex);
      expect(people).toHaveLength(100);
      expect(people.every((p) => p.estimated.chestCm === null && p.measured.chestCm! > 60)).toBe(true);
    }
  });

  it("answers every case cleanly, and women's estimates pick a woman's size better than men's", () => {
    const s = brandSweep(items, sample);
    for (const g of [s.women, s.men]) {
      expect(g.noAnswer).toBe(0);
      expect(g.badCells).toBe(0);
      expect(g.heavierSmaller).toBe(0);
    }
    expect(s.women.agree).toBeGreaterThan(s.women.agreeOtherSex);
    expect(s.oneSizeFits).toBeGreaterThan(0.2);
    expect(s.oneSizeFits).toBeLessThan(0.9);
  });
});
