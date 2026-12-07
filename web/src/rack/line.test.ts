import { describe, expect, it } from 'vitest';
import { addToLine, cardState, doneKeys, finishInLine, firstInLine, hasKey, isLook, lineKeys, lookKey, nextInLine, partsOf, phaseOf, removeFromLine, resumeLine, retryInLine, startLine, stopLine } from './line';
import { lineLeft, rackTime, roughly, secondsLeft } from './time';

describe('the line', () => {
  it('starts with the first piece and keeps the rest in rack order', () => {
    const r = startLine(['a', 'b', 'c', 'a']);
    expect(r).toMatchObject({ cur: 'a', line: ['b', 'c'], fin: [], stopped: false, first: 'a' });
    expect(phaseOf(r)).toBe('running');
    expect(lineKeys(r)).toEqual(['a', 'b', 'c']);
  });

  it('finishes one piece at a time, in order, and ends done', () => {
    let r = startLine(['a', 'b']);
    r = finishInLine(r, 'b', true);
    expect(r.cur).toBe('a');
    r = finishInLine(r, 'a', true);
    expect(r).toMatchObject({ cur: 'b', fin: ['a'], last: 'a' });
    r = finishInLine(r, 'b', false);
    expect(r).toMatchObject({ cur: null, fin: ['a', 'b'], failed: ['b'] });
    expect(phaseOf(r)).toBe('done');
    expect(doneKeys(r)).toEqual(['a']);
    expect(cardState(r, 'a')).toBe('done');
    expect(cardState(r, 'b')).toBe('failed');
  });

  it('Next moves a waiting piece to the front without touching the one being tried on', () => {
    const r = nextInLine(startLine(['a', 'b', 'c', 'd']), 'd');
    expect(r).toMatchObject({ cur: 'a', line: ['d', 'b', 'c'] });
    expect(nextInLine(r, 'a')).toBe(r);
  });

  it('Stop puts the current piece back at the front as not tried; Resume carries on with it', () => {
    let r = stopLine(startLine(['a', 'b', 'c']));
    expect(r).toMatchObject({ cur: null, line: ['a', 'b', 'c'], stopped: true });
    expect(phaseOf(r)).toBe('stopped');
    expect(cardState(r, 'b')).toBe('notTried');
    r = resumeLine(r);
    expect(r).toMatchObject({ cur: 'a', line: ['b', 'c'], stopped: false });
  });

  it('pieces added join the end, or start at once when nothing is waiting', () => {
    let r = addToLine(startLine(['a']), 'b');
    expect(r.line).toEqual(['b']);
    r = finishInLine(finishInLine(r, 'a', true), 'b', true);
    expect(r.cur).toBeNull();
    r = addToLine(r, 'c');
    expect(r.cur).toBe('c');
    expect(addToLine(stopLine(r), 'd')).toMatchObject({ cur: null, line: ['c', 'd'] });
  });

  it('a removed piece leaves; removing the current one moves on unless stopped', () => {
    let r = startLine(['a', 'b', 'c']);
    r = removeFromLine(r, 'a');
    expect(r).toMatchObject({ cur: 'b', line: ['c'] });
    r = removeFromLine(stopLine(r), 'b');
    expect(r).toMatchObject({ cur: null, line: ['c'], stopped: true });
  });

  it('Retry tries a failed piece next, or at once when the line is idle', () => {
    let r = finishInLine(startLine(['a', 'b']), 'a', false);
    r = retryInLine(r, 'a');
    expect(r).toMatchObject({ cur: 'b', line: ['a'], failed: [], fin: [] });
    r = finishInLine(finishInLine(r, 'b', true), 'a', false);
    expect(r.cur).toBeNull();
    expect(retryInLine(r, 'a')).toMatchObject({ cur: 'a', failed: [] });
    expect(retryInLine(r, 'b')).toBe(r);
  });
});

describe('rack time', () => {
  it('says time roughly, the way the design does', () => {
    expect(roughly(23)).toBe('23 s');
    expect(roughly(69)).toBe('1 min');
    expect(rackTime(6)).toBe('2 min');
    expect(rackTime(12)).toBe('5 min');
    expect(secondsLeft(5000)).toBe(18);
    expect(secondsLeft(60_000)).toBe(1);
    expect(lineLeft(10_000, 2)).toBe(59);
    expect(lineLeft(null, 1)).toBe(23);
  });
});

describe('looks in the line', () => {
  it('names a look by its top and bottoms, and splits it back', () => {
    const key = lookKey('E1.09', 'E2.32');
    expect(isLook(key)).toBe(true);
    expect(isLook('E1.09')).toBe(false);
    expect(partsOf(key)).toEqual(['E1.09', 'E2.32']);
  });

  it('puts a new look first: next while one runs, now when nothing does', () => {
    const running = startLine(['a', 'b', 'c']);
    expect(firstInLine(running, 'a+x')).toMatchObject({ cur: 'a', line: ['a+x', 'b', 'c'] });
    const idle = { ...startLine([]), fin: ['a'] };
    expect(firstInLine(idle, 'a+x')).toMatchObject({ cur: 'a+x', line: [] });
    const stopped = stopLine(running);
    expect(firstInLine(stopped, 'a+x')).toMatchObject({ cur: null, stopped: true, line: ['a+x', 'a', 'b', 'c'] });
  });

  it('never adds a look twice', () => {
    const r = firstInLine(startLine(['a']), 'a+x');
    expect(firstInLine(r, 'a+x')).toBe(r);
    expect(hasKey(r, 'a+x')).toBe(true);
  });
});
