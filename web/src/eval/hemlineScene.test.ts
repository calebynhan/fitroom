import { describe, expect, it } from 'vitest';
import { drawnHemlineEval } from './hemlineScene';

describe('the hemline lock on a drawn standing photo', () => {
  it('locks a dress, a skirt and shorts a size longer and shorter (bare legs revealed, covered legs stretched), each within a centimetre (2 px here), and touches nothing off the legs', () => {
    const r = drawnHemlineEval();
    expect(r.locked).toBe(9);
    expect(r.cases.filter((c) => c.mode === 'reveal').map((c) => c.change)).toEqual(['shorter', 'shorter', 'shorter']);
    expect(r.errorCm!).toBeLessThanOrEqual(1);
    expect(r.strayPixels).toBe(0);
  });
});
