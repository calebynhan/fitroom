import { describe, expect, it } from 'vitest';
import { rackOn } from './flag';

describe('rackOn', () => {
  it('is on only with the flag and our own server', () => {
    expect(rackOn('1', { id: 'localhost:7860' })).toBe(true);
    expect(rackOn('1', null)).toBe(false);
    expect(rackOn(undefined, { id: 'localhost:7860' })).toBe(false);
    expect(rackOn('0', { id: 'localhost:7860' })).toBe(false);
    expect(rackOn('true', { id: 'localhost:7860' })).toBe(false);
  });
});
