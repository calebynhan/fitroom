import { create } from 'zustand';
import { VIEWS, type View } from '@api/look';
import type { Selection, Slot } from '../catalog/types';
import type { LookCaption } from '../look/request';

/** About how long one photo takes; drives the estimated progress bars. */
export const EXPECTED_SHOT_MS = 35_000;

export type ViewState =
  | { kind: 'waiting' }
  /** `status`: what is happening now ("Third in line"); `expectedMs`: drives the estimated progress bar. */
  | { kind: 'working'; startedAt: number; status?: string; expectedMs?: number }
  /**
   * `note`: the photo is usable but incomplete (e.g. the top went on, the bottoms could not). `before`: the shopper's own
   * photo it was made from (try-on), for the before / after comparison. `top`: that photo wearing only the top (try-on
   * with a top): where the hem lock reads the hem the model drew (tryon/hemShown.ts). `topBefore`: when the top pass ran
   * on the photo with the trousers lifted to grey (tryon/prime.ts), that photo: `top` was made from it, not `before`.
   */
  | { kind: 'done'; image: string; note?: string; before?: string; top?: string; topBefore?: string }
  | { kind: 'error'; message: string; detail: string | null; retryable: boolean };

/** The front shot again with one item in another size (costs no look). */
export interface CompareShot {
  size: string;
  state: ViewState;
}

export interface Look {
  key: string;
  caption: LookCaption;
  /** The views this look has, in order (four for generated looks; front [+ side] for try-on looks). */
  order: View[];
  views: Record<View, ViewState>;
  /** Size comparisons of this look, per slot. */
  compares?: Partial<Record<Slot, CompareShot>>;
  /** Shown above the photos, e.g. why a reshoot was abandoned. */
  notice?: string;
  /** The outfit it shows (try-on looks), so the shopper can go back to it. */
  outfit?: Partial<Record<Slot, Selection>>;
  /** When it was started (newest first in "Your try-ons"). */
  startedAt?: number;
}

interface LooksStore {
  /** Looks by key, so going back to an earlier outfit shows its photos again at no cost. */
  looks: Record<string, Look>;
  /** Key of the look being shot right now (one at a time). */
  busy: string | null;
  /** The most recently started look, shown (marked out of date) after the shopper changes something. */
  latest: string | null;
  /** Looks this visitor has left, as last reported by the server. */
  remaining: number | null;
  start: (key: string, caption: LookCaption, order?: View[], outfit?: Partial<Record<Slot, Selection>>) => void;
  setView: (key: string, view: View, state: ViewState) => void;
  /** Adds a view to a look (the try-on side photo, shot on request). */
  addView: (key: string, view: View) => void;
  setCompare: (key: string, slot: Slot, shot: CompareShot) => void;
  setBusy: (key: string | null) => void;
  setRemaining: (remaining: number | null) => void;
  /** Puts an earlier look back (a reshoot whose front shot failed must not cost the photos already made). */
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

/** True while there are photos only this tab holds (reload or close loses them), or a shoot is running. */
export function hasUnsavedPhotos(s: Pick<LooksStore, 'looks' | 'busy'>): boolean {
  return s.busy !== null || Object.values(s.looks).some((l) => doneCount(l) > 0);
}

export function doneCount(look: Look | undefined): number {
  return look ? look.order.filter((v) => look.views[v].kind === 'done').length : 0;
}
