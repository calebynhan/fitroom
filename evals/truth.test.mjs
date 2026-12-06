import { describe, expect, it } from 'vitest';
import { compareMetrics } from './compare.mjs';
import { truthMetrics } from './truth.mjs';

const brand = (over = {}) => ({ brand: 'Banana Republic', cases: 2, sized: 2, sizeRight: 0.5, photos: 4, hemErrorCm: 1.2, hemStepErrorCm: 0.8, widthStepErrorCm: null, ...over });

describe('ground-truth metrics', () => {
  it('gives each brand its own rows, keyed by the brand', () => {
    const { defs, values } = truthMetrics([brand(), brand({ brand: 'UNIQLO' })]);
    expect(defs.filter((d) => d.kind === 'gate').map((d) => d.id)).toContain('truth.banana-republic.hemErrorCm');
    expect(values['truth.uniqlo.sizeRight']).toBe(0.5);
  });

  it('fails a brand whose hem got worse than its baseline, and not one with nothing to measure', () => {
    const { defs, values } = truthMetrics([brand({ hemErrorCm: 2.1 })]);
    const { rows, failed } = compareMetrics(defs, values, { 'truth.banana-republic.hemErrorCm': 1.2, 'truth.banana-republic.sizeRight': 0.5, 'truth.banana-republic.hemStepErrorCm': 0.8 });
    expect(failed).toBe(true);
    expect(rows.find((r) => r.id === 'truth.banana-republic.widthStepErrorCm').status).toBe('same');
  });

  it('counts a brand that vanished from the photos as not measured', () => {
    const { defs, values } = truthMetrics([brand({ hemErrorCm: null })]);
    expect(compareMetrics(defs, values, { 'truth.banana-republic.hemErrorCm': 1.2 }).failed).toBe(true);
    const base = { 'truth.gap.hemErrorCm': 1 };
    const gone = truthMetrics([brand()], base);
    expect(compareMetrics(gone.defs, gone.values, base).failed).toBe(true);
  });
});
