import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogItem } from '../catalog/types';
import { useApp } from '../state/store';
import { useRack } from './rack';
import { resetRunner, runnerState, setPieceRunner, startRunner, type PieceOutcome, type Target } from './runner';

vi.mock('../tryon/shoot', () => ({ cancelTryOn: vi.fn(), makeTryOnLook: vi.fn(), tryOnInput: vi.fn() }));

function item(id: string, slot: 'top' | 'bottom' = 'top'): CatalogItem {
  return { id, name: `Piece ${id}`, price: 10, salePrice: null, slot, shape: slot === 'top' ? 'tee' : 'pants', fabric: 'jersey', fit: 'regular', url: 'https://www.uniqlo.com/', image: `https://image.uniqlo.com/${id}.jpg`, colors: [{ code: '09', name: 'Black', hex: '#111111', swatch: '' }], sizes: ['S', 'M'], sizeChart: null };
}

interface Call {
  key: string;
  resolve: (o: PieceOutcome) => void;
}

const listeners: (() => void)[] = [];
const page = { visibilityState: 'visible' as DocumentVisibilityState, addEventListener: (_: 'visibilitychange', fn: () => void) => void listeners.push(fn) };
const setVisibility = (state: DocumentVisibilityState) => {
  page.visibilityState = state;
  for (const fn of listeners) fn();
};

const calls: Call[] = [];
let running = 0;
let maxAtOnce = 0;

beforeEach(() => {
  calls.length = 0;
  running = 0;
  maxAtOnce = 0;
  resetRunner();
  setPieceRunner((piece: Target) => {
    running += 1;
    maxAtOnce = Math.max(maxAtOnce, running);
    let resolve!: (o: PieceOutcome) => void;
    const done = new Promise<PieceOutcome>((r) => {
      resolve = (o) => {
        running -= 1;
        r(o);
      };
    });
    calls.push({ key: piece.key, resolve });
    return { look: `look-${piece.key}`, done };
  });
  setVisibility('visible');
  startRunner(page);
  const pieces = ['a', 'b', 'c'].map((id) => ({ key: `${id}.09`, store: 'uniqlo', item: item(id), colorCode: '09' }));
  useRack.setState({ pieces, run: null, looks: {}, errors: {}, view: 'you', toast: '' });
});

afterEach(() => useRack.setState({ run: null }));

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('the rack runner', () => {
  it('tries on one piece at a time, in rack order, and records each result', async () => {
    useRack.getState().start();
    expect(calls.map((c) => c.key)).toEqual(['a.09']);
    expect(useRack.getState().looks['a.09']).toBe('look-a.09');
    calls[0].resolve({ kind: 'done' });
    await flush();
    expect(calls.map((c) => c.key)).toEqual(['a.09', 'b.09']);
    calls[1].resolve({ kind: 'failed', message: 'Busy.' });
    await flush();
    calls[2].resolve({ kind: 'done' });
    await flush();
    const { run, errors } = useRack.getState();
    expect(run).toMatchObject({ fin: ['a.09', 'b.09', 'c.09'], failed: ['b.09'], cur: null });
    expect(errors).toEqual({ 'b.09': 'Busy.' });
    expect(maxAtOnce).toBe(1);
  });

  it('Stop cancels the piece being tried on and ignores its result; Resume starts it again after the old run ends', async () => {
    const { cancelTryOn } = await import('../tryon/shoot');
    useRack.getState().start();
    useRack.getState().stop();
    expect(cancelTryOn).toHaveBeenCalled();
    useRack.getState().resume();
    expect(calls).toHaveLength(1);
    calls[0].resolve({ kind: 'failed', message: 'Cancelled.' });
    await flush();
    expect(useRack.getState().run?.failed).toEqual([]);
    expect(calls.map((c) => c.key)).toEqual(['a.09', 'a.09']);
    expect(maxAtOnce).toBe(1);
  });

  it('never starts a second try-on while a cancelled one is still ending', async () => {
    useRack.getState().start();
    useRack.getState().remove('a.09');
    expect(useRack.getState().run?.cur).toBe('b.09');
    expect(calls).toHaveLength(1);
    expect(runnerState()).toMatchObject({ active: 'a.09', cancelled: true });
    calls[0].resolve({ kind: 'done' });
    await flush();
    expect(calls.map((c) => c.key)).toEqual(['a.09', 'b.09']);
    expect(useRack.getState().run?.fin).toEqual([]);
    expect(maxAtOnce).toBe(1);
  });

  it('Next only changes what comes after the current piece', async () => {
    useRack.getState().start();
    useRack.getState().next('c.09');
    calls[0].resolve({ kind: 'done' });
    await flush();
    expect(calls.map((c) => c.key)).toEqual(['a.09', 'c.09']);
  });

  it('a photo change drops the run and its try-ons, and cancels the piece in flight', async () => {
    useRack.getState().start();
    useApp.setState((s) => ({ photoVersion: s.photoVersion + 1 }));
    expect(useRack.getState().run).toBeNull();
    expect(useRack.getState().looks).toEqual({});
    calls[0].resolve({ kind: 'done' });
    await flush();
    expect(calls).toHaveLength(1);
    expect(runnerState().active).toBeNull();
  });

  it('a failure while the tab was hidden is tried again when it comes back, not marked failed', async () => {
    useRack.getState().start();
    setVisibility('hidden');
    calls[0].resolve({ kind: 'failed', message: 'Lost the connection.' });
    await flush();
    expect(useRack.getState().run).toMatchObject({ cur: 'a.09', failed: [] });
    expect(calls).toHaveLength(1);
    setVisibility('visible');
    expect(calls.map((c) => c.key)).toEqual(['a.09', 'a.09']);
  });

  it('tries on a look as one target with both pieces', async () => {
    const pants = { key: 'p.09', store: 'uniqlo', item: item('p', 'bottom'), colorCode: '09' };
    useRack.setState((s) => ({ pieces: [...s.pieces, pants] }));
    let target: Target | null = null;
    setPieceRunner((t) => {
      target = t;
      return { look: 'look', done: new Promise<PieceOutcome>(() => {}) };
    });
    useRack.setState({ run: { cur: null, line: ['a.09+p.09'], fin: [], failed: [], stopped: true, last: null, first: null } });
    useRack.getState().resume();
    expect(target).toMatchObject({ key: 'a.09+p.09', top: { key: 'a.09' }, bottom: { key: 'p.09' } });
  });

  it('a key that no longer names a piece is finished as not tried, and the line goes on', async () => {
    useRack.setState({ run: { cur: null, line: ['gone.09', 'b.09'], fin: [], failed: [], stopped: true, last: null, first: null } });
    useRack.getState().resume();
    expect(calls.map((c) => c.key)).toEqual(['b.09']);
    expect(useRack.getState().run?.fin).toEqual(['gone.09']);
  });
});
