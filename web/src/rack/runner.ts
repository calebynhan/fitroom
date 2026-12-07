import { useAccount } from '../account/store';
import type { Selection } from '../catalog/types';
import { useLooks } from '../state/looks';
import { useApp } from '../state/store';
import { cancelTryOn, makeTryOnLook, tryOnInput } from '../tryon/shoot';
import { partsOf } from './line';
import { needOf, type Need } from './pay';
import { slotPieces, useRack, type Piece } from './rack';

export type PieceOutcome = { kind: 'done' } | { kind: 'failed'; message: string } | { kind: 'cancelled' } | { kind: 'paywall'; need: Need };

export interface PieceRun {
  look: string | null;
  done: Promise<PieceOutcome>;
}

export interface Target {
  key: string;
  top: Piece | null;
  bottom: Piece | null;
}

export type PieceRunner = (target: Target) => PieceRun;

export function targetOf(key: string, pieces: Piece[]): Target | null {
  const parts = slotPieces(partsOf(key), pieces);
  return parts ? { key, ...parts } : null;
}

const selectionOf = (piece: Piece | null): Selection | null => (piece ? { itemId: piece.item.id, colorCode: piece.colorCode } : null);

const NOT_STARTED = "Couldn't start this try-on.";

function versionOf(look: string): number | null {
  try {
    const v = (JSON.parse(look) as { v?: unknown }).v;
    return typeof v === 'number' ? v : null;
  } catch {
    return null;
  }
}

export function dropOldLooks(): void {
  const { looks, busy } = useLooks.getState();
  const version = useApp.getState().photoVersion;
  const keep = Object.fromEntries(Object.entries(looks).filter(([key]) => key === busy || versionOf(key) === version));
  if (Object.keys(keep).length !== Object.keys(looks).length) useLooks.setState({ looks: keep, latest: null });
}

export const tryOnPiece: PieceRunner = (target) => {
  useApp.setState({ outfit: { top: selectionOf(target.top), bottom: selectionOf(target.bottom) } });
  const input = tryOnInput(useApp.getState());
  if (!input.ready) return { look: null, done: Promise.resolve({ kind: 'failed', message: NOT_STARTED }) };
  let need: Need | null = null;
  const unwatch = useAccount.subscribe((s, prev) => {
    if (s.dialog !== prev.dialog) need = needOf(s.dialog?.kind) ?? need;
  });
  const done = makeTryOnLook()
    .then((): PieceOutcome => {
      const view = useLooks.getState().looks[input.key]?.views.front;
      if (view?.kind === 'done') return { kind: 'done' };
      if (need) return { kind: 'paywall', need };
      return { kind: 'failed', message: view?.kind === 'error' ? view.message : NOT_STARTED };
    })
    .finally(unwatch);
  return { look: input.key, done };
};

let runPiece: PieceRunner = tryOnPiece;
let active: { key: string; cancelled: boolean; hidden: boolean } | null = null;
let waitVisible = false;

export function setPieceRunner(runner: PieceRunner): void {
  runPiece = runner;
}

export function runnerState(): { active: string | null; cancelled: boolean; waitVisible: boolean } {
  return { active: active?.key ?? null, cancelled: active?.cancelled ?? false, waitVisible };
}

export function resetRunner(): void {
  active = null;
  waitVisible = false;
}

export interface Page {
  visibilityState: DocumentVisibilityState;
  addEventListener: (type: 'visibilitychange', listener: () => void) => void;
}

let page: Page | null = null;

function hidden(): boolean {
  return page?.visibilityState === 'hidden';
}

function reconcile(): void {
  const { run } = useRack.getState();
  if (active && !active.cancelled && run?.cur !== active.key) {
    active.cancelled = true;
    cancelTryOn();
  }
  pump();
}

function pump(): void {
  const { run, pieces } = useRack.getState();
  if (!run?.cur || active || (waitVisible && hidden())) return;
  waitVisible = false;
  const target = targetOf(run.cur, pieces);
  if (!target) {
    useRack.getState().finished(run.cur, false, NOT_STARTED);
    return;
  }
  const mine = { key: target.key, cancelled: false, hidden: hidden() };
  active = mine;
  let started: PieceRun;
  try {
    started = runPiece(target);
  } catch (err: unknown) {
    console.error('[rack] try-on did not start', err);
    started = { look: null, done: Promise.resolve({ kind: 'failed', message: NOT_STARTED }) };
  }
  if (started.look) useRack.getState().started(target.key, started.look);
  void started.done
    .catch((err: unknown): PieceOutcome => {
      console.error('[rack] try-on failed', err);
      return { kind: 'failed', message: NOT_STARTED };
    })
    .then((outcome) => {
      if (active === mine) active = null;
      dropOldLooks();
      const now = useRack.getState().run;
      if (mine.cancelled || outcome.kind === 'cancelled' || now?.cur !== mine.key) {
        reconcile();
        return;
      }
      if (outcome.kind === 'paywall') {
        useRack.getState().paywalled(mine.key, outcome.need);
        if (outcome.need === 'buy') useAccount.getState().closeDialog();
        return;
      }
      if (outcome.kind === 'failed' && (mine.hidden || hidden())) {
        waitVisible = true;
        reconcile();
        return;
      }
      useRack.getState().finished(mine.key, outcome.kind === 'done', outcome.kind === 'failed' ? outcome.message : undefined);
    });
}

function onVisibility(): void {
  if (hidden()) {
    if (active) active.hidden = true;
    return;
  }
  pump();
}

let started = false;

export function startRunner(on: Page | null = typeof document === 'undefined' ? null : document): void {
  if (started) return;
  started = true;
  page = on;
  useRack.subscribe((s, prev) => {
    if (s.run !== prev.run || s.pieces !== prev.pieces) reconcile();
  });
  useApp.subscribe((s, prev) => {
    if (s.photoVersion !== prev.photoVersion) dropOldLooks();
  });
  page?.addEventListener('visibilitychange', onVisibility);
}
