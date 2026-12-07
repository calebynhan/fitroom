import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { RACK_JOURNEY, RACK_REQUIRED, RACK_STEPS } from './rack-journey.mjs';
import { wordBudget } from './words.mjs';

const design = JSON.parse(await readFile(new URL('../fixtures/rack-design.json', import.meta.url), 'utf8'));
const designDir = new URL('../../../docs/design/rack/', import.meta.url);

describe('rack journey', () => {
  it('was measured on the committed design files (node e2e/rack-design.mjs after a design change)', async () => {
    for (const [file, sha] of Object.entries(design.source.files)) {
      const bytes = await readFile(new URL(file, designDir));
      expect(createHash('sha256').update(bytes).digest('hex'), file).toBe(sha);
    }
    expect(design.journey).toEqual(RACK_JOURNEY);
  });

  it('has the design numbers every step needs', () => {
    expect(design.tapsToFirstPhoto).toBeGreaterThan(0);
    const screens = RACK_STEPS.flatMap((s) => s.screens);
    expect(screens).toEqual(RACK_JOURNEY.screens);
    for (const kind of ['phone', 'desktop']) for (const s of screens) expect(design.words[kind][s]?.count, `${kind} ${s}`).toBeGreaterThan(0);
  });

  it('requires steps in journey order, so a later step is never required before the one it needs', () => {
    const ids = RACK_STEPS.map((s) => s.id);
    expect(RACK_REQUIRED.every((id) => ids.includes(id))).toBe(true);
    expect(RACK_REQUIRED).toEqual(ids.slice(0, RACK_REQUIRED.length));
  });

  it('allows a tenth more words than the design, rounded up', () => {
    expect(wordBudget(4)).toBe(5);
    expect(wordBudget(9)).toBe(10);
    expect(wordBudget(30)).toBe(33);
    expect(wordBudget(39)).toBe(43);
  });
});
