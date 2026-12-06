// Outfits as links: ?top=E453754-000.67.S&bottom=E475598-000.09&scene=studio (other brands: ?top=br:811426.811426012.M,
// ?top=brandy:imogen-top.dark-navy-blue)
// Only what was picked (item, colour, a hand-picked size, the setting). Never photos or measurements: a link may be
// posted anywhere, and the recipient gets their own size from their own measurements.
import type { Selection, Slot } from '../catalog/types';
import type { SceneId } from '../look/scenes';

export type SharedOutfit = { outfit: Partial<Record<Slot, Selection>>; scene?: SceneId };

/** UNIQLO's ids, or another brand's "<key>:<id>" (api/_lib/brands/hosts.ts). */
const ID = /^(E\d{6}-\d{3}|[a-z]{2,8}:[a-z0-9-]{1,80})$/;
const CODE = /^[A-Za-z0-9-]{1,40}$/;
const SIZE = /^[A-Za-z0-9./ -]{1,16}$/;
const SCENES: readonly string[] = ['studio', 'city', 'night'];

function encodeSelection(s: Selection): string {
  return [s.itemId, s.colorCode, ...(s.size ? [s.size] : [])].join('.');
}

/** "E453754-000.67.S" -> selection, or null when malformed (links get mangled in chats). */
export function decodeSelection(value: string | null): Selection | null {
  if (!value) return null;
  const m = value.trim().match(/^(E\d{6}-\d{3}|[a-z]{2,8}:[a-z0-9-]{1,80})\.([A-Za-z0-9-]{1,40})(?:\.(.{1,16}))?$/);
  if (!m || !ID.test(m[1]) || !CODE.test(m[2]) || (m[3] !== undefined && !SIZE.test(m[3]))) return null;
  return { itemId: m[1], colorCode: m[2], ...(m[3] ? { size: m[3] } : {}) };
}

/** The query string for an outfit ("?top=...&bottom=...&scene=..."). */
export function outfitQuery(o: SharedOutfit): string {
  const params = new URLSearchParams();
  if (o.outfit.top) params.set('top', encodeSelection(o.outfit.top));
  if (o.outfit.bottom) params.set('bottom', encodeSelection(o.outfit.bottom));
  if (o.scene) params.set('scene', o.scene);
  return `?${params.toString()}`;
}

export function shareUrl(o: SharedOutfit, origin: string): string {
  return `${origin}/${outfitQuery(o)}`;
}

/** The outfit in a URL's query, or null when it has none. */
export function parseOutfitQuery(search: string): SharedOutfit | null {
  const params = new URLSearchParams(search);
  const top = decodeSelection(params.get('top'));
  const bottom = decodeSelection(params.get('bottom'));
  if (!top && !bottom) return null;
  const scene = params.get('scene');
  return {
    outfit: { ...(top ? { top } : {}), ...(bottom ? { bottom } : {}) },
    ...(scene && SCENES.includes(scene) ? { scene: scene as SceneId } : {}),
  };
}
