import { create } from 'zustand';
import { useAccount } from '../account/store';
import { safeStorage } from '../body/profile';
import { colorLabel, findColor, isOnePiece, parseCatalog, productImage, type CatalogItem } from '../catalog/types';
import { useApp } from '../state/store';
import { addToLine, finishInLine, firstInLine, hasKey, isLook, lookKey, MAX_PIECES, nextInLine, partsOf, removeFromLine, resumeLine, retryInLine, startLine, stopLine, type Line } from './line';
import { canGoOn, PAYWALL_TOAST, type Need } from './pay';
import type { Store } from './stores';

export type RackView = 'stores' | 'store' | 'links' | 'rack' | 'you' | 'wall' | 'piece' | 'compare' | 'kept';

export interface Piece {
  key: string;
  store: string;
  item: CatalogItem;
  colorCode: string;
  size?: string;
}

export type Shelf = { kind: 'loading' } | { kind: 'ready'; items: CatalogItem[] } | { kind: 'error' };

interface RackState {
  stores: Store[] | null;
  store: Store | null;
  shelves: Record<string, Shelf>;
  colours: Record<string, string>;
  tab: string;
  pieces: Piece[];
  view: RackView;
  run: Line | null;
  looks: Record<string, string>;
  errors: Record<string, string>;
  toast: string;
  open: string | null;
  other: string | null;
  kept: string[];
  paywall: Need | null;
  setStores: (stores: Store[]) => void;
  openStore: (store: Store) => void;
  setShelf: (store: string, shelf: Shelf) => void;
  setTab: (tab: string) => void;
  pickColour: (itemId: string, code: string) => void;
  toggle: (store: string, item: CatalogItem, code: string) => void;
  remove: (key: string) => void;
  go: (view: RackView) => void;
  start: () => void;
  stop: () => void;
  resume: () => void;
  next: (key: string) => void;
  retry: (key: string) => void;
  started: (key: string, look: string) => void;
  finished: (key: string, ok: boolean, error?: string) => void;
  paywalled: (key: string, need: Need) => void;
  dropRun: (toast: string) => void;
  say: (toast: string) => void;
  openPiece: (key: string) => void;
  closePiece: () => void;
  setSize: (key: string, size: string) => void;
  keep: (key: string) => void;
  compare: (other?: string) => void;
  wearWith: (a: string, b: string) => void;
  addPieces: (pieces: Piece[], toast: string) => void;
}

const RACK_KEY = 'fitroom.rack.v1';
const KEPT_KEY = 'fitroom.kept.v1';

export const pieceKey = (itemId: string, code: string): string => `${itemId}.${code}`;

export function pieceName(piece: Pick<Piece, 'item'>): string {
  return piece.item.name;
}

export function pieceColour(piece: Pick<Piece, 'item' | 'colorCode'>): string {
  return colorLabel(piece.item, piece.colorCode);
}

export function pieceImage(piece: Pick<Piece, 'item' | 'colorCode'>): string | undefined {
  return productImage(piece.item, piece.colorCode) ?? piece.item.image;
}

export function canTryOn(item: CatalogItem): boolean {
  return Boolean(item.image || item.colors.some((c) => c.image));
}

function isPiece(v: unknown): v is Piece {
  const p = v as Partial<Piece> | null;
  return !!p && typeof p.key === 'string' && typeof p.store === 'string' && typeof p.colorCode === 'string' && (p.size === undefined || typeof p.size === 'string') && parseCatalog([p.item]).length === 1;
}

export function loadPieces(storage: Pick<Storage, 'getItem'> | null = safeStorage()): Piece[] {
  try {
    const raw = storage?.getItem(RACK_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list
      .filter(isPiece)
      .slice(0, MAX_PIECES)
      .map((p) => {
        const code = findColor(p.item, p.colorCode).code;
        const size = p.size && p.item.sizes.includes(p.size) ? { size: p.size } : {};
        return { key: pieceKey(p.item.id, code), store: p.store, item: p.item, colorCode: code, ...size };
      });
  } catch {
    return [];
  }
}

function savePieces(pieces: Piece[]): void {
  try {
    safeStorage()?.setItem(RACK_KEY, JSON.stringify(pieces));
  } catch {
    return;
  }
}

export function loadKept(storage: Pick<Storage, 'getItem'> | null = safeStorage()): string[] {
  try {
    const raw = storage?.getItem(KEPT_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return [...new Set(list.filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length < 600))].slice(0, MAX_PIECES * 4);
  } catch {
    return [];
  }
}

function saveKept(kept: string[]): void {
  try {
    safeStorage()?.setItem(KEPT_KEY, JSON.stringify(kept));
  } catch {
    return;
  }
}

export function slotPieces(keys: string[], pieces: Piece[]): { top: Piece | null; bottom: Piece | null } | null {
  const parts = keys.map((k) => pieces.find((p) => p.key === k));
  if (parts.length === 0 || parts.length > 2 || parts.some((p) => !p)) return null;
  const top = parts.find((p) => p!.item.slot === 'top') ?? null;
  const bottom = parts.find((p) => p!.item.slot === 'bottom') ?? null;
  if (parts.length === 2 && (!top || !bottom || isOnePiece(top.item))) return null;
  return { top, bottom };
}

export function keysWith(r: Line | null, piece: string): string[] {
  if (!r) return [];
  return [...new Set([...r.fin, ...(r.cur ? [r.cur] : []), ...r.line])].filter((k) => isLook(k) && partsOf(k).includes(piece));
}

function withCatalog(pieces: Piece[]): void {
  const { catalog } = useApp.getState();
  const missing = pieces.filter((p) => !catalog.some((i) => i.id === p.item.id));
  if (missing.length) useApp.setState({ catalog: [...catalog, ...new Map(missing.map((p) => [p.item.id, p.item])).values()] });
}

const pieces = loadPieces();
withCatalog(pieces);
const fresh = useApp.getState().profile;
if (fresh.heightCm === null && fresh.weightKg === null && fresh.units !== 'metric') useApp.getState().setProfile({ units: 'metric' });

export const useRack = create<RackState>()((set, get) => ({
  stores: null,
  store: null,
  shelves: {},
  colours: {},
  tab: 'all',
  pieces,
  view: 'stores',
  run: null,
  looks: {},
  errors: {},
  toast: '',
  open: null,
  other: null,
  kept: loadKept(),
  paywall: null,
  setStores: (stores) => set({ stores }),
  openStore: (store) => set({ store, view: store.file ? 'store' : 'links', tab: 'all', toast: '' }),
  setShelf: (store, shelf) => set((s) => ({ shelves: { ...s.shelves, [store]: shelf } })),
  setTab: (tab) => set({ tab }),
  pickColour: (itemId, code) => set((s) => ({ colours: { ...s.colours, [itemId]: code } })),
  toggle: (store, item, code) => {
    const key = pieceKey(item.id, code);
    const s = get();
    if (s.pieces.some((p) => p.key === key)) {
      get().remove(key);
      return;
    }
    if (s.pieces.length >= MAX_PIECES) {
      set({ toast: `Your rack is full (${MAX_PIECES})` });
      return;
    }
    const piece: Piece = { key, store, item, colorCode: code };
    set({ pieces: [...s.pieces, piece], run: s.run ? addToLine(s.run, key) : null, toast: '' });
  },
  remove: (key) =>
    set((s) => {
      const gone = [key, ...(isLook(key) ? [] : keysWith(s.run, key))];
      const looks = { ...s.looks };
      const errors = { ...s.errors };
      let run = s.run;
      for (const k of gone) {
        delete looks[k];
        delete errors[k];
        if (run) run = removeFromLine(run, k);
      }
      const view = s.view === 'piece' || s.view === 'compare' ? 'wall' : s.view;
      const pieces = isLook(key) ? s.pieces : s.pieces.filter((p) => p.key !== key);
      return { pieces, run, looks, errors, view, open: null, kept: s.kept.filter((k) => !gone.includes(k)), toast: 'Removed' };
    }),
  go: (view) => set((s) => ({ view, toast: '', open: view === 'piece' || view === 'compare' ? s.open : null })),
  start: () =>
    set((s) => {
      if (s.run) return { view: 'wall', toast: '' };
      if (s.pieces.length === 0) return {};
      return { run: startLine(s.pieces.map((p) => p.key)), looks: {}, errors: {}, view: 'wall', toast: '', paywall: null };
    }),
  stop: () => set((s) => (s.run ? { run: stopLine(s.run) } : {})),
  resume: () => set((s) => (s.run ? { run: resumeLine(s.run), paywall: null } : {})),
  next: (key) => set((s) => (s.run ? { run: nextInLine(s.run, key) } : {})),
  retry: (key) =>
    set((s) => {
      if (!s.run) return {};
      const errors = { ...s.errors };
      delete errors[key];
      return { run: retryInLine(s.run, key), errors };
    }),
  started: (key, look) => set((s) => ({ looks: { ...s.looks, [key]: look } })),
  finished: (key, ok, error) =>
    set((s) => {
      if (!s.run || s.run.cur !== key) return {};
      const errors = { ...s.errors };
      if (ok) delete errors[key];
      else errors[key] = error ?? '';
      return { run: finishInLine(s.run, key, ok), errors };
    }),
  paywalled: (key, need) => set((s) => (s.run && s.run.cur === key ? { run: stopLine(s.run), paywall: need, toast: PAYWALL_TOAST[need] } : {})),
  dropRun: (toast) =>
    set((s) => ({ run: null, looks: {}, errors: {}, open: null, other: null, paywall: null, view: ['wall', 'piece', 'compare', 'kept'].includes(s.view) ? 'you' : s.view, toast })),
  say: (toast) => set({ toast }),
  openPiece: (key) => set({ open: key, view: 'piece', toast: '' }),
  closePiece: () => set({ open: null, view: 'wall', toast: '' }),
  setSize: (key, size) => set((s) => ({ pieces: s.pieces.map((p) => (p.key === key && p.item.sizes.includes(size) ? { ...p, size } : p)) })),
  keep: (key) => set((s) => ({ kept: s.kept.includes(key) ? s.kept.filter((k) => k !== key) : [...s.kept, key] })),
  compare: (other) =>
    set((s) => {
      const done = s.run ? s.run.fin.filter((k) => !s.run!.failed.includes(k) && k !== s.open) : [];
      const pick = other && done.includes(other) ? other : s.other && done.includes(s.other) ? s.other : done[0];
      return pick ? { other: pick, view: 'compare', toast: '' } : {};
    }),
  wearWith: (a, b) =>
    set((s) => {
      const parts = slotPieces([a, b], s.pieces);
      if (!s.run || !parts?.top || !parts.bottom) return {};
      const key = lookKey(parts.top.key, parts.bottom.key);
      if (hasKey(s.run, key)) return s.run.fin.includes(key) ? { open: key, view: 'piece', toast: '' } : { open: null, view: 'wall', toast: '' };
      return { run: firstInLine(s.run, key), open: null, view: 'wall', toast: 'Next in line' };
    }),
  addPieces: (more, toast) =>
    set((s) => {
      const have = new Set(s.pieces.map((p) => p.key));
      const fresh = more.filter((p) => !have.has(p.key) && have.add(p.key)).slice(0, Math.max(0, MAX_PIECES - s.pieces.length));
      let run = s.run;
      for (const p of fresh) if (run) run = addToLine(run, p.key);
      return { pieces: [...s.pieces, ...fresh], run, toast };
    }),
}));

useRack.subscribe((s, prev) => {
  if (s.kept !== prev.kept) saveKept(s.kept);
});

useAccount.subscribe((a, prev) => {
  if (a.view === prev.view) return;
  const { paywall, run, resume } = useRack.getState();
  if (!paywall || !run?.stopped) return;
  if (canGoOn(a.view, paywall)) {
    if (paywall === 'signin' && !canGoOn(a.view, 'buy')) useRack.setState({ paywall: 'buy' });
    else resume();
  }
});

useRack.subscribe((s, prev) => {
  if (s.pieces === prev.pieces) return;
  savePieces(s.pieces);
  withCatalog(s.pieces);
});

useApp.subscribe((state, prev) => {
  if (state.photoVersion === prev.photoVersion) return;
  const removed = !state.photos.front && Boolean(prev.photos.front);
  const { run } = useRack.getState();
  if (run || Object.keys(useRack.getState().looks).length) useRack.getState().dropRun(removed && run ? 'Photo removed, and its try-ons' : '');
  if (removed) useRack.setState({ kept: [] });
});

export async function loadShelf(store: Store, fetcher: typeof fetch = fetch, again = false): Promise<void> {
  const { shelves, setShelf } = useRack.getState();
  const kind = shelves[store.key]?.kind;
  if (!store.file || kind === 'ready' || kind === 'loading' || (kind === 'error' && !again)) return;
  setShelf(store.key, { kind: 'loading' });
  try {
    const res = await fetcher(store.file);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const items = parseCatalog(await res.json());
    if (items.length === 0) throw new Error('no items');
    setShelf(store.key, { kind: 'ready', items });
  } catch (err: unknown) {
    console.error('[rack] store did not load', store.key, err);
    setShelf(store.key, { kind: 'error' });
  }
}
