import { create } from 'zustand';
import { loadProfile, safeStorage, saveProfile, type Profile } from '../body/profile';
import { isOnePiece, type CatalogItem, type Selection, type Slot } from '../catalog/types';
import { DEFAULT_SCENE, SCENE_IDS, type SceneId } from '../look/scenes';
import type { PhotoSlot, PreparedPhoto } from '../photos/prepare';

export const DEFAULT_TOP_ID = 'E453754-000';
export const DEFAULT_BOTTOM_ID = 'E475598-000';
const DEFAULT_COLORS: Record<string, string> = { [DEFAULT_TOP_ID]: '67', [DEFAULT_BOTTOM_ID]: '09' };
const OUTFIT_KEY = 'fitroom.outfit.v1';

type Outfit = Record<Slot, Selection | null>;

interface AppState {
  catalog: CatalogItem[];
  outfit: Outfit;
  scene: SceneId;
  profile: Profile;
  photos: Record<PhotoSlot, PreparedPhoto | null>;
  photoVersion: number;

  setCatalog: (items: CatalogItem[]) => void;
  addItem: (item: CatalogItem) => void;
  wear: (item: CatalogItem, colorCode?: string) => void;
  setColor: (slot: Slot, colorCode: string) => void;
  setSize: (slot: Slot, size: string | undefined) => void;
  setScene: (scene: SceneId) => void;
  applyOutfit: (outfit: Partial<Record<Slot, Selection>>, scene?: SceneId) => Slot[];
  setProfile: (patch: Partial<Profile>) => void;
  setPhoto: (slot: PhotoSlot, photo: PreparedPhoto | null) => void;
}

interface Saved {
  outfit?: Partial<Outfit>;
  scene?: unknown;
}

function loadSaved(): Saved {
  try {
    const raw = safeStorage()?.getItem(OUTFIT_KEY);
    return raw ? (JSON.parse(raw) as Saved) : {};
  } catch {
    return {};
  }
}

function isSelection(v: unknown): v is Selection {
  const s = v as Partial<Selection> | null;
  return !!s && typeof s.itemId === 'string' && typeof s.colorCode === 'string' && (s.size === undefined || typeof s.size === 'string');
}

export function validSelection(items: CatalogItem[], selection: unknown, slot: Slot): Selection | null {
  if (!isSelection(selection)) return null;
  const item = items.find((i) => i.id === selection.itemId && i.slot === slot);
  if (!item || item.colors.length === 0) return null;
  const colorCode = item.colors.some((c) => c.code === selection.colorCode) ? selection.colorCode : item.colors[0].code;
  const sizeOk = selection.size !== undefined && Array.isArray(item.sizes) && item.sizes.includes(selection.size);
  return { itemId: item.id, colorCode, ...(sizeOk ? { size: selection.size } : {}) };
}

function resolveSelection(items: CatalogItem[], saved: unknown, id: string, slot: Slot): Selection | null {
  const valid = validSelection(items, saved, slot);
  if (valid && isSelection(saved) && valid.colorCode === saved.colorCode) return valid;
  const item = items.find((i) => i.id === id) ?? items.find((i) => i.slot === slot);
  if (!item) return null;
  const preferred = item.colors.find((c) => c.code === DEFAULT_COLORS[item.id]);
  return { itemId: item.id, colorCode: (preferred ?? item.colors[0]).code };
}

const saved = loadSaved();

export const useApp = create<AppState>()((set, get) => ({
  catalog: [],
  outfit: { top: null, bottom: null },
  scene: SCENE_IDS.includes(saved.scene as SceneId) ? (saved.scene as SceneId) : DEFAULT_SCENE,
  profile: loadProfile(),
  photos: { front: null, side: null, face: null },
  photoVersion: 0,

  setCatalog: (items) =>
    set((s) => ({
      catalog: items,
      outfit: {
        top: s.outfit.top ?? resolveSelection(items, saved.outfit?.top, DEFAULT_TOP_ID, 'top'),
        bottom: s.outfit.bottom ?? resolveSelection(items, saved.outfit?.bottom, DEFAULT_BOTTOM_ID, 'bottom'),
      },
    })),
  addItem: (item) => set((s) => ({ catalog: [item, ...s.catalog.filter((i) => i.id !== item.id)] })),
  wear: (item, colorCode) =>
    set((s) => {
      const top = s.outfit.top && s.catalog.find((i) => i.id === s.outfit.top!.itemId);
      const dropDress = item.slot === 'bottom' && !!top && isOnePiece(top);
      return { outfit: { ...s.outfit, ...(dropDress ? { top: null } : {}), [item.slot]: { itemId: item.id, colorCode: colorCode ?? item.colors[0].code } } };
    }),
  setColor: (slot, colorCode) =>
    set((s) => {
      const current = s.outfit[slot];
      return current ? { outfit: { ...s.outfit, [slot]: { ...current, colorCode } } } : {};
    }),
  setSize: (slot, size) =>
    set((s) => {
      const current = s.outfit[slot];
      return current ? { outfit: { ...s.outfit, [slot]: { ...current, size } } } : {};
    }),
  setScene: (scene) => set({ scene }),
  applyOutfit: (outfit, scene) => {
    const { catalog } = get();
    const next = { ...get().outfit };
    const applied: Slot[] = [];
    for (const slot of ['top', 'bottom'] as const) {
      const valid = outfit[slot] ? validSelection(catalog, outfit[slot], slot) : null;
      if (valid) {
        next[slot] = valid;
        applied.push(slot);
      }
    }
    set({ outfit: next, ...(scene && SCENE_IDS.includes(scene) ? { scene } : {}) });
    return applied;
  },
  setProfile: (patch) => set((s) => ({ profile: { ...s.profile, ...patch } })),
  setPhoto: (slot, photo) => set((s) => ({ photos: { ...s.photos, [slot]: photo }, photoVersion: s.photoVersion + 1 })),
}));

useApp.subscribe((s, prev) => {
  if (s.profile !== prev.profile) saveProfile(s.profile);
  if (s.outfit !== prev.outfit || s.scene !== prev.scene) {
    try {
      safeStorage()?.setItem(OUTFIT_KEY, JSON.stringify({ outfit: s.outfit, scene: s.scene }));
    } catch {
    }
  }
});
