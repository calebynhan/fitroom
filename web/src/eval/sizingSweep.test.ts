import { describe, expect, it } from 'vitest';
import catalog from '../../public/catalog.json';
import { EMPTY_PROFILE } from '../body/profile';
import { parseCatalog } from '../catalog/types';
import { auditBodies, sizingSweep } from './sizingSweep';

const items = parseCatalog(catalog);

describe('sizing sweep', () => {
  it("covers the audit's grid: 100 men's bodies from 155 to 200 cm and BMI 17 to 35", () => {
    const bodies = auditBodies();
    expect(bodies).toHaveLength(100);
    expect(Math.min(...bodies.map((b) => b.heightCm!))).toBe(155);
    expect(Math.max(...bodies.map((b) => b.heightCm!))).toBe(200);
    expect(bodies.every((b) => b.chestCm === null && b.waistCm === null)).toBe(true); // height + weight only
  });

  it('finds nothing wrong with the shipped size pick on the catalog', () => {
    const sweep = sizingSweep(items);
    expect(sweep.cases).toBe(items.length * 100);
    expect({ ...sweep, flipRate: undefined, items: 0, bodies: 0, cases: 0 }).toEqual({
      items: 0,
      bodies: 0,
      cases: 0,
      noAnswer: 0,
      badCells: 0,
      heavierSmaller: 0,
      prefOrder: 0,
      tightInRange: 0,
      mislabelled: 0,
      flipRate: undefined,
    });
    for (const rate of Object.values(sweep.flipRate)) {
      expect(rate).toBeGreaterThan(0);
      expect(rate).toBeLessThan(1);
    }
  });

  it('counts each 1-SD error once per direction', () => {
    const one = sizingSweep(items.slice(0, 1), [{ ...EMPTY_PROFILE, heightCm: 178, weightKg: 72 }]);
    expect(one.cases).toBe(1);
    expect([0, 0.5, 1]).toContain(items[0].slot === 'top' ? one.flipRate.tops : one.flipRate.pants);
  });
});
