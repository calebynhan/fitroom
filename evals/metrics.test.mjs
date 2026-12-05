import { describe, expect, it } from 'vitest';
import { notes, valuesOf } from './metrics.mjs';

const shown = (size, set) => ({ size, lock: 'test', widthCm: 45, hem: true, sleeves: true, sidesCm: null, ...set });
const fixture = (roomier) => ({ landmarks: true, top: { aboveGarment: 0.27, colourDE: 3.36 }, bottom: null, roomier });
const data = (standing) => ({
  webTests: { testResults: [] },
  rootTests: { testResults: [] },
  measure: { sizing: {}, page: { consoleErrors: [], pageErrors: [] }, photo: fixture({ unmeasured: 'seated' }), ...(standing === undefined ? {} : { standing }) },
});

describe('standing fixture metrics', () => {
  it('counts the sizes whose hem, sleeves and sides the top lock set', () => {
    const r = { gainCm: 0.35, expectedCm: 2.55, ratio: 0.14, pick: shown('M', { sidesCm: 0 }), up: shown('L', { sleeves: false }) };
    const v = valuesOf(data(fixture(r)));
    expect(v['standing.hemLocked']).toBe(2);
    expect(v['standing.sleevesLocked']).toBe(1);
    expect(v['capability.widthLock.standing']).toBe(1); // 0 cm = the chart size's width already: set
    expect(v['capability.sizeUpRoomier.standing']).toBe(0.14);
    expect(v['standing.identityDrift']).toBe(0.27);
    expect(v['standing.landmarks']).toBe(1);
  });

  it('reads an unmeasured size up as nothing set, and a missing fixture as not measured', () => {
    expect(valuesOf(data(fixture({ unmeasured: 'no landmarks on the photo' })))['standing.hemLocked']).toBe(0);
    const missing = valuesOf(data(undefined));
    expect(missing['standing.hemLocked']).toBeNull();
    expect(missing['capability.widthLock.standing']).toBeNull();
    expect(missing['standing.identityDrift']).toBeNull();
  });

  it('says what each size up rests on under the table', () => {
    const r = { gainCm: 0.35, expectedCm: 2.55, ratio: 0.14, pick: shown('M'), up: shown('L') };
    const lines = notes(data(fixture(r)));
    expect(lines.some((l) => l.startsWith('size up, seated: '))).toBe(true);
    expect(lines.some((l) => l.startsWith('size up, standing: chest width in the photo M 45.0 cm'))).toBe(true);
  });
});
