import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { FIXTURE_IDS, FIXTURES } from './fixtures.mjs';
import { sniffImage } from './imaging.mjs';

const dir = new URL('../fixtures/', import.meta.url);

/** Width and height from a PNG's IHDR or a JPEG's first frame header (SOF0-SOF15, not DHT/JPG/DAC). */
function dimensions(bytes) {
  if (sniffImage(bytes) === 'image/png') return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  for (let i = 2; i + 9 < bytes.length; ) {
    const marker = bytes[i + 1];
    const length = bytes.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: bytes.readUInt16BE(i + 7), height: bytes.readUInt16BE(i + 5) };
    i += 2 + length;
  }
  return null;
}

describe('try-on fixtures', () => {
  it('lists the seated fixture first (verify:live sends its photo) and the standing one', () => {
    expect(FIXTURE_IDS).toEqual(['seated', 'standing', 'dark']);
    for (const id of FIXTURE_IDS) expect(FIXTURES[id].id).toBe(id);
  });

  it.each(FIXTURE_IDS)('%s: the photo and its try-on are images of the same size (the mock cuts one from the other)', async (id) => {
    const { person, result } = FIXTURES[id];
    const [p, r] = await Promise.all([readFile(new URL(person, dir)), readFile(new URL(result, dir))]);
    expect(sniffImage(p)).not.toBeNull();
    expect(sniffImage(r)).not.toBeNull();
    expect(dimensions(r)).toEqual(dimensions(p));
  });

  it.each(FIXTURE_IDS)('%s: the chest patch lies inside the photo', (id) => {
    const { x, y, w, h } = FIXTURES[id].chest;
    expect(Math.min(x, y, w, h)).toBeGreaterThan(0);
    expect(x + w).toBeLessThanOrEqual(1);
    expect(y + h).toBeLessThanOrEqual(1);
  });

  it.each(FIXTURE_IDS)('%s: names the pose tips its photo gets', (id) => {
    expect(FIXTURES[id].poseTips.length).toBeGreaterThan(0);
    for (const re of FIXTURES[id].poseTips) expect(re).toBeInstanceOf(RegExp);
  });

  it('the standing caption check takes the hem and sleeves, with or without the width, and nothing less', () => {
    const want = FIXTURES.standing.lockCaption;
    expect(want.test('FRONT · HEM AND SLEEVES AT SIZE M')).toBe(true);
    expect(want.test('FRONT · HEM, SLEEVES AND WIDTH AT SIZE L')).toBe(true);
    expect(want.test('FRONT · HEM AT SIZE M')).toBe(false);
    expect(want.test('FRONT')).toBe(false);
  });
});
