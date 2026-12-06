import { create } from 'zustand';
import { VIEWS, type View } from '@api/look';
import type { Selection, Slot } from '../catalog/types';
import type { LookCaption } from '../look/request';

export const EXPECTED_SHOT_MS = 35_000;

export type ViewState =
  | { kind: 'waiting' }
  | { kind: 'working'; startedAt: number; status?: string; expectedMs?: number }
  | { kind: 'done'; image: string; note?: string; before?: string; top?: string; topBefore?: string }
  | { kind: 'error'; message: string; detail: string | null; retryable: boolean };

export interface CompareShot {
  size: string;
  state: ViewState;
}

export interface Look {
  key: string;
  caption: LookCaption;
  order: View[];
  views: Record<View, ViewState>;
  compares?: Partial<Record<Slot, CompareShot>>;
  notice?: string;
  outfit?: Partial<Record<Slot, Selection>>;
  startedAt?: number;
}

interface LooksStore {
  looks: Record<string, Look>;
  busy: string | null;
  latest: string | null;
  remaining: number | null;
  start: (key: string, caption: LookCaption, order?: View[], outfit?: Partial<Record<Slot, Selection>>) => void;
  setView: (key: string, view: View, state: ViewState) => void;
  addView: (key: string, view: View) => void;
  setCompare: (key: string, slot: Slot, shot: CompareShot) => void;
  setBusy: (key: string | null) => void;
  setRemaining: (remaining: number | null) => void;
  restore: (look: Look, notice: string) => void;
}

const allWaiting = (): Record<View, ViewState> =>
  Object.fromEntries(VIEWS.map((v) => [v, { kind: 'waiting' }])) as Record<View, ViewState>;

export const useLooks = create<LooksStore>()((set) => ({
  looks: {},
  busy: null,
  latest: null,
  remaining: null,
  start: (key, caption, order = [...VIEWS], outfit) =>
    set((s) => ({ latest: key, looks: { ...s.looks, [key]: { key, caption, order, views: allWaiting(), outfit, startedAt: Date.now() } } })),
  setView: (key, view, state) =>
    set((s) => {
      const look = s.looks[key];
      return look ? { looks: { ...s.looks, [key]: { ...look, views: { ...look.views, [view]: state } } } } : {};
    }),
  addView: (key, view) =>
    set((s) => {
      const look = s.looks[key];
      if (!look || look.order.includes(view)) return {};
      return { looks: { ...s.looks, [key]: { ...look, order: [...look.order, view], views: { ...look.views, [view]: { kind: 'waiting' } } } } };
    }),
  setCompare: (key, slot, shot) =>
    set((s) => {
      const look = s.looks[key];
      return look ? { looks: { ...s.looks, [key]: { ...look, compares: { ...look.compares, [slot]: shot } } } } : {};
    }),
  setBusy: (busy) => set({ busy }),
  setRemaining: (remaining) => set((s) => ({ remaining: remaining ?? s.remaining })),
  restore: (look, notice) => set((s) => ({ looks: { ...s.looks, [look.key]: { ...look, notice } } })),
}));

export function hasUnsavedPhotos(s: Pick<LooksStore, 'looks' | 'busy'>): boolean {
  return s.busy !== null || Object.values(s.looks).some((l) => doneCount(l) > 0);
}

export function doneCount(look: Look | undefined): number {
  return look ? look.order.filter((v) => look.views[v].kind === 'done').length : 0;
}
