import { productUrlForId } from '@api/brands/hosts';
import { productPageUrl } from '@api/uniqlo';
import { fetchProduct } from '../catalog/fetchProduct';
import { findColor, type CatalogItem, type Selection } from '../catalog/types';
import { decodeSelection, parseOutfitQuery } from '../outfit/share';
import { useApp } from '../state/store';
import { MAX_PIECES } from './line';
import { loadShelf, pieceKey, useRack, type Piece } from './rack';
import type { Store } from './stores';

export const RACK_PARAM = 'rack';
const SEP = '~';

function encodePiece(p: Pick<Piece, 'item' | 'colorCode' | 'size'>): string {
  const text = [p.item.id, p.colorCode, ...(p.size ? [p.size] : [])].join('.');
  return encodeURIComponent(text).replace(/%3A/gi, ':').replace(/%2F/gi, '/');
}

export function rackQuery(pieces: Pick<Piece, 'item' | 'colorCode' | 'size'>[]): string {
  const seen = new Set<string>();
  const parts = pieces.filter((p) => !seen.has(pieceKey(p.item.id, p.colorCode)) && seen.add(pieceKey(p.item.id, p.colorCode))).slice(0, MAX_PIECES);
  return parts.length ? `?${RACK_PARAM}=${parts.map(encodePiece).join(SEP)}` : '';
}

export function rackUrl(pieces: Pick<Piece, 'item' | 'colorCode' | 'size'>[], origin: string): string {
  return `${origin}/${rackQuery(pieces)}`;
}

export function parseRackQuery(search: string): Selection[] {
  const params = new URLSearchParams(search);
  const value = params.get(RACK_PARAM);
  if (value !== null) {
    const seen = new Set<string>();
    return value
      .split(SEP)
      .map((part) => decodeSelection(part))
      .filter((s): s is Selection => s !== null && !seen.has(pieceKey(s.itemId, s.colorCode)) && Boolean(seen.add(pieceKey(s.itemId, s.colorCode))))
      .slice(0, MAX_PIECES);
  }
  const outfit = parseOutfitQuery(search)?.outfit;
  return outfit ? [outfit.top, outfit.bottom].filter((s): s is Selection => Boolean(s)) : [];
}

const slug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function storeKeyOf(item: CatalogItem, stores: Store[]): string {
  const name = item.brand ?? 'UNIQLO';
  return stores.find((s) => s.name.toLowerCase() === name.toLowerCase())?.key ?? slug(name);
}

function known(id: string): CatalogItem | undefined {
  const { shelves } = useRack.getState();
  for (const shelf of Object.values(shelves)) {
    const hit = shelf.kind === 'ready' ? shelf.items.find((i) => i.id === id) : undefined;
    if (hit) return hit;
  }
  return useApp.getState().catalog.find((i) => i.id === id);
}

async function itemFor(id: string, stores: Store[]): Promise<CatalogItem | null> {
  const have = known(id);
  if (have) return have;
  if (!id.includes(':')) {
    const uniqlo = stores.find((s) => s.file && s.name.toLowerCase() === 'uniqlo');
    if (uniqlo) {
      await loadShelf(uniqlo);
      const shelved = known(id);
      if (shelved) return shelved;
    }
  }
  const url = id.includes(':') ? productUrlForId(id) : productPageUrl(id);
  if (!url) return null;
  const result = await fetchProduct(url);
  return 'id' in result ? result : null;
}

export async function piecesFor(selections: Selection[], stores: Store[]): Promise<{ pieces: Piece[]; missed: number }> {
  const items = await Promise.all(selections.map((s) => itemFor(s.itemId, stores).catch(() => null)));
  const pieces: Piece[] = [];
  selections.forEach((s, i) => {
    const item = items[i];
    if (!item) return;
    const code = findColor(item, s.colorCode).code;
    const size = s.size && item.sizes.includes(s.size) ? { size: s.size } : {};
    pieces.push({ key: pieceKey(item.id, code), store: storeKeyOf(item, stores), item, colorCode: code, ...size });
  });
  return { pieces, missed: selections.length - pieces.length };
}

export function linkToast(added: number, missed: number, found: number): string {
  if (added === 0) return found ? 'Already on your rack' : "Couldn't load this link";
  const what = `${added} ${added === 1 ? 'piece' : 'pieces'} from a link`;
  return missed ? `${what}; ${missed} didn't load` : what;
}

let handled = false;

export async function openRackLink(stores: Store[], win: Pick<Window, 'location' | 'history'> | null = typeof window === 'undefined' ? null : window): Promise<void> {
  if (handled || !win) return;
  handled = true;
  const selections = parseRackQuery(win.location.search);
  if (selections.length === 0) return;
  const url = new URL(win.location.href);
  for (const key of [RACK_PARAM, 'top', 'bottom', 'scene']) url.searchParams.delete(key);
  win.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  const { pieces, missed } = await piecesFor(selections, stores);
  const before = useRack.getState().pieces.length;
  useRack.getState().addPieces(pieces, '');
  const added = useRack.getState().pieces.length - before;
  useRack.setState({ toast: linkToast(added, missed, pieces.length), view: pieces.length ? 'rack' : useRack.getState().view });
}
