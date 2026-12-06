import { create } from 'zustand';
import { safeStorage } from '../body/profile';
import { colorLabel, findColor, parseCatalog, productImage, type CatalogItem } from '../catalog/types';
import { useApp } from '../state/store';
import { addToLine, finishInLine, MAX_PIECES, nextInLine, removeFromLine, resumeLine, retryInLine, startLine, stopLine, type Line } from './line';
import type { Store } from './stores';

export type RackView = 'stores' | 'store' | 'links' | 'rack' | 'you' | 'wall' | 'piece' | 'kept';

export interface Piece {
  key: string;
  store: string;
  item: CatalogItem;
  colorCode: string;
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
  dropRun: (toast: string) => void;
  say: (toast: string) => void;
}

const RACK_KEY = 'fitroom.rack.v1';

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
  return !!p && typeof p.key === 'string' && typeof p.store === 'string' && typeof p.colorCode === 'string' && parseCatalog([p.item]).length === 1;
}

export function loadPieces(storage: Pick<Storage, 'getItem'> | null = safeStorage()): Piece[] {
  try {
    const raw = storage?.getItem(RACK_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list.filter(isPiece).slice(0, MAX_PIECES).map((p) => ({ ...p, colorCode: findColor(p.item, p.colorCode).code, key: pieceKey(p.item.id, findColor(p.item, p.colorCode).code) }));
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
      const looks = { ...s.looks };
      delete looks[key];
      const errors = { ...s.errors };
      delete errors[key];
      const view = s.view === 'piece' ? 'wall' : s.view;
      return { pieces: s.pieces.filter((p) => p.key !== key), run: s.run ? removeFromLine(s.run, key) : null, looks, errors, view, toast: 'Removed' };
    }),
  go: (view) => set({ view, toast: '' }),
  start: () =>
    set((s) => {
      if (s.run) return { view: 'wall', toast: '' };
      if (s.pieces.length === 0) return {};
      return { run: startLine(s.pieces.map((p) => p.key)), looks: {}, errors: {}, view: 'wall', toast: '' };
    }),
  stop: () => set((s) => (s.run ? { run: stopLine(s.run) } : {})),
  resume: () => set((s) => (s.run ? { run: resumeLine(s.run) } : {})),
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
  dropRun: (toast) =>
    set((s) => ({ run: null, looks: {}, errors: {}, view: ['wall', 'piece', 'kept'].includes(s.view) ? 'you' : s.view, toast })),
  say: (toast) => set({ toast }),
}));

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
