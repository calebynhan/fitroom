import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { arrivalProblems, checkScreen, firstPhotoProblems } from './rack.mjs';
import { RACK_GATES } from './rack-journey.mjs';

const design = JSON.parse(await readFile(new URL('../fixtures/rack-design.json', import.meta.url), 'utf8'));
const words = (n) => ({ count: n, words: Array.from({ length: n }, () => 'word') });
const pieces = ['Tee', 'Pants', 'Sweater'];

describe('rack gates', () => {
  it('passes a screen at the design word count plus a tenth, with a way forward', () => {
    expect(checkScreen('phone', 'piece', words(43), ['Buy M']).problems).toEqual([]);
    expect(checkScreen('phone', 'stores', words(design.words.phone.stores.count), ['UNIQLO']).problems).toEqual([]);
  });

  it('fails a wordier screen, and says the words', () => {
    const { problems, budget } = checkScreen('phone', 'piece', words(44), ['Buy M']);
    expect(budget).toBe(43);
    expect(problems.join()).toMatch(/44 words on screen, the design has 39 \(at most 43\)/);
  });

  it('fails a screen with nothing to tap', () => {
    expect(checkScreen('desktop', 'kept', words(1), []).problems.join()).toMatch(/no way forward/);
  });

  it('fails more taps than the design, or a slow first result on the mocked server only', () => {
    expect(firstPhotoProblems({ taps: design.tapsToFirstPhoto, seconds: 3, mocked: true })).toEqual([]);
    expect(firstPhotoProblems({ taps: design.tapsToFirstPhoto + 1, seconds: 3, mocked: true }).join()).toMatch(/taps to the first photo/);
    expect(firstPhotoProblems({ taps: 9, seconds: RACK_GATES.firstResultS + 1, mocked: true }).join()).toMatch(/first result took/);
    expect(firstPhotoProblems({ taps: 9, seconds: 70, mocked: false })).toEqual([]);
  });

  it('wants results in rack order, one by one, one try-on at a time', () => {
    const steady = [
      { name: 'Tee', s: 3 },
      { name: 'Pants', s: 4.6 },
      { name: 'Sweater', s: 6.1 },
    ];
    expect(arrivalProblems({ arrivals: steady, pieces, passMs: 1500, mocked: true, maxAtOnce: 1 })).toEqual([]);
    expect(arrivalProblems({ arrivals: [steady[1], steady[0], steady[2]], pieces, passMs: 1500, mocked: true, maxAtOnce: 1 }).join()).toMatch(/rack's order/);
    const together = steady.map((a) => ({ ...a, s: 3 }));
    expect(arrivalProblems({ arrivals: together, pieces, passMs: 1500, mocked: true, maxAtOnce: 1 }).join()).toMatch(/not one by one/);
    expect(arrivalProblems({ arrivals: steady, pieces, passMs: 1500, mocked: true, maxAtOnce: 3 }).join()).toMatch(/3 try-ons ran at once/);
    expect(arrivalProblems({ arrivals: together, pieces, passMs: 1500, mocked: false, maxAtOnce: null })).toEqual([]);
  });
});
