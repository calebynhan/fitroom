import { useEffect, useMemo, useRef, useState } from 'react';
import type { View } from '@api/look';
import { fitPrefs, sizingBody, type Profile } from '../body/profile';
import type { CatalogItem, Selection, Shape } from '../catalog/types';
import { pickSize, preferredSize, TOP_TAPER_CM } from '../fit/sizing';
import { trackHemLock } from '../analytics';
import { bodyOf, type Body } from '../photos/body';
import type { Look, ViewState } from '../state/looks';
import { useApp } from '../state/store';
import { lockTopHem, torsoCrop, type Crop, type SkipReason, type TopWidth } from './hemLock';
import { SHORT_SLEEVE_CM } from './sleeveLock';

export const HEM_LOCK = import.meta.env.VITE_HEM_LOCK !== '0';
export const SLEEVE_LOCK = import.meta.env.VITE_SLEEVE_LOCK !== '0';
export const WIDTH_LOCK = import.meta.env.VITE_WIDTH_LOCK !== '0';

export interface HemRequest {
  image: string;
  top: string;
  photo: string;
  statureCm: number;
  lengthCm: number;
  sleeveCm?: number;
  width?: TopWidth;
  size: string;
}

export type HemResult =
  | { image: string; hem: boolean; hemSkip?: SkipReason; movedCm: number; sleeves: boolean; widthCm: number | null; crop: Crop | null }
  | { skipped: SkipReason | 'error' };

export const LOCKED_SHAPES: ReadonlySet<Shape> = new Set<Shape>(['tee', 'sweater']);

export function hemRequest(
  look: Look,
  view: View,
  state: ViewState,
  catalog: CatalogItem[],
  profile: Profile,
  outfitTop: Selection | null | undefined,
  size?: string,
  sleeves = true,
): HemRequest | null {
  if (!HEM_LOCK || view !== 'front' || state.kind !== 'done' || !state.top || !state.before) return null;
  const shot = look.outfit?.top;
  if (!shot) return null;
  const selection = outfitTop && outfitTop.itemId === shot.itemId ? outfitTop : shot;
  const item = catalog.find((i) => i.id === selection.itemId);
  const body = sizingBody(profile);
  if (!item?.sizeChart || !body || !LOCKED_SHAPES.has(item.shape)) return null;
  const chosen = size ?? selection.size ?? preferredSize(item, body, fitPrefs(profile).top);
  const spec = chosen ? item.sizeChart[chosen] : undefined;
  const lengthCm = spec?.garment?.lengthCm ?? spec?.lengthCm;
  if (!chosen || !lengthCm) return null;
  const sleeveCm = SLEEVE_LOCK && sleeves ? spec?.garment?.sleeveCm : undefined;
  const short = sleeveCm !== undefined && sleeveCm < SHORT_SLEEVE_CM;
  const chart = pickSize(item, body)?.chart;
  const chestCm = spec?.garment?.chestCm;
  const anchorChestCm = chart ? item.sizeChart[chart]?.garment?.chestCm : undefined;
  const width: TopWidth | undefined =
    WIDTH_LOCK && chestCm && anchorChestCm
      ? {
          body: { chestCm: body.chestCm, waistCm: body.waistCm, hipsCm: body.hipsCm },
          garment: { chestCm, taperCm: TOP_TAPER_CM[item.fit] ?? TOP_TAPER_CM.regular },
          anchorChestCm,
        }
      : undefined;
  return { image: state.image, top: state.top, photo: state.topBefore ?? state.before, statureCm: body.heightCm, lengthCm, ...(short ? { sleeveCm } : {}), ...(width ? { width } : {}), size: chosen };
}

const ids = new Map<string, number>();
let nextId = 0;
const results = new Map<string, HemResult>();
const running = new Map<string, Promise<HemResult>>();
const MAX_PHOTOS = 12;
const MAX_RESULTS = 24;

function remember(key: string, result: HemResult): void {
  results.delete(key);
  results.set(key, result);
  while (results.size > MAX_RESULTS) results.delete(results.keys().next().value!);
}

function keyOf(req: HemRequest): string {
  let id = ids.get(req.image);
  if (id === undefined) {
    id = nextId++;
    ids.set(req.image, id);
    while (ids.size > MAX_PHOTOS) {
      const [oldImage, oldId] = ids.entries().next().value!;
      ids.delete(oldImage);
      for (const k of results.keys()) if (k.startsWith(`${oldId}|`)) results.delete(k);
    }
  }
  const wd = req.width;
  const width = wd ? `${wd.garment.chestCm}|${wd.anchorChestCm}|${wd.garment.taperCm}|${wd.body.chestCm}|${wd.body.waistCm}|${wd.body.hipsCm}` : '';
  return `${id}|${req.lengthCm}|${req.sleeveCm ?? ''}|${req.statureCm}|${width}`;
}

export function hemResultNow(req: HemRequest): HemResult | undefined {
  const key = keyOf(req);
  const result = results.get(key);
  if (result) remember(key, result);
  return result;
}

const BODY_WAIT_MS = 15_000;

export function hemLockFor(req: HemRequest, body?: Body | null, track = true): Promise<HemResult> {
  const key = keyOf(req);
  const known = results.get(key);
  if (known) return Promise.resolve(known);
  let job = running.get(key);
  if (!job) {
    let transient = false;
    job = (async (): Promise<HemResult> => {
      try {
        let waited = false;
        const landmarks =
          body === undefined
            ? await Promise.race([bodyOf(req.photo), new Promise<null>((resolve) => setTimeout(() => ((waited = true), resolve(null)), BODY_WAIT_MS))])
            : body;
        if (!landmarks) {
          transient = body === null || waited;
          return { skipped: 'no landmarks' };
        }
        const lock = await lockTopHem(req.image, req.photo, landmarks, req.statureCm, req.lengthCm, req.top, req.sleeveCm, req.width);
        return 'skipped' in lock
          ? lock
          : {
              image: lock.image,
              hem: lock.hem,
              ...(lock.hemSkip ? { hemSkip: lock.hemSkip } : {}),
              movedCm: lock.movedCm,
              sleeves: lock.sleeves,
              widthCm: lock.widthCm,
              crop: torsoCrop(landmarks, lock.width, lock.height),
            };
      } catch (err: unknown) {
        console.warn('[hem] left as drawn', err);
        return { skipped: 'error' };
      }
    })().then((result) => {
      running.delete(key);
      if (!transient) remember(key, result);
      if (track) {
        if ('image' in result && result.hem) trackHemLock('moved', undefined, result.movedCm, result.sleeves, result.widthCm ?? undefined);
        else if ('image' in result) trackHemLock('skipped', result.hemSkip, undefined, false, result.widthCm ?? undefined);
        else trackHemLock('skipped', result.skipped);
      }
      return result;
    });
    running.set(key, job);
  }
  return job;
}

export function warmHemLock(req: HemRequest | null, body: Body | null, ms = 4000, signal?: AbortSignal): Promise<void> {
  if (!req || signal?.aborted) return Promise.resolve();
  return Promise.race([
    hemLockFor(req, body).then(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, ms)),
    new Promise<void>((resolve) => signal?.addEventListener('abort', () => resolve(), { once: true })),
  ]);
}

export interface Shown {
  image: string;
  hemSize?: string;
  hem?: boolean;
  sleeves?: boolean;
  width?: boolean;
}

export function lockedParts(shown: { hem?: boolean; sleeves?: boolean; width?: boolean }): string {
  const parts = [shown.hem !== false && 'hem', shown.sleeves && 'sleeves', shown.width && 'width'].filter(Boolean) as string[];
  if (parts.length <= 1) return parts[0] ?? 'hem';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function partsOf(result: { hem: boolean; sleeves: boolean; widthCm: number | null }): Pick<Shown, 'hem' | 'sleeves' | 'width'> {
  return { hem: result.hem, sleeves: result.sleeves, width: result.widthCm !== null };
}

export function shownNow(look: Look, view: View, state: ViewState): Shown | null {
  if (state.kind !== 'done') return null;
  const { catalog, profile, outfit } = useApp.getState();
  const req = hemRequest(look, view, state, catalog, profile, outfit.top);
  const result = req ? hemResultNow(req) : undefined;
  return req && result && 'image' in result ? { image: result.image, hemSize: req.size, ...partsOf(result) } : { image: state.image };
}

function useHemResult(req: HemRequest | null, track: boolean): HemResult | undefined {
  const [settled, setSettled] = useState<{ req: HemRequest; result: HemResult } | null>(null);
  const known = (req ? hemResultNow(req) : undefined) ?? (settled && settled.req === req ? settled.result : undefined);
  const missing = Boolean(req) && !known;
  useEffect(() => {
    if (!req || !missing) return;
    let live = true;
    void hemLockFor(req, undefined, track).then((result) => live && setSettled({ req, result }));
    return () => {
      live = false;
    };
  }, [req, missing, track]);
  return known;
}

export function useShown(look: Look, view: View, state: ViewState | undefined = look.views[view]): Shown | null {
  const catalog = useApp((s) => s.catalog);
  const profile = useApp((s) => s.profile);
  const outfitTop = useApp((s) => s.outfit.top);
  const req = useMemo(() => (state ? hemRequest(look, view, state, catalog, profile, outfitTop) : null), [look, view, state, catalog, profile, outfitTop]);
  const result = useHemResult(req, true);
  const last = useRef<{ base: string; shown: Shown } | null>(null);
  if (!state || state.kind !== 'done') return null;
  let shown: Shown;
  if (req && result) shown = 'image' in result ? { image: result.image, hemSize: req.size, ...partsOf(result) } : { image: state.image };
  else if (req && last.current?.base === state.image) shown = last.current.shown;
  else shown = { image: state.image };
  last.current = { base: state.image, shown };
  return shown;
}

export function useHemAt(look: Look, size: string | null | undefined, sleeves = true): HemResult | 'pending' | null {
  const catalog = useApp((s) => s.catalog);
  const profile = useApp((s) => s.profile);
  const outfitTop = useApp((s) => s.outfit.top);
  const state = look.views.front;
  const req = useMemo(
    () => (size ? hemRequest(look, 'front', state, catalog, profile, outfitTop, size, sleeves) : null),
    [look, state, size, sleeves, catalog, profile, outfitTop],
  );
  const result = useHemResult(req, false);
  if (!req) return null;
  return result ?? 'pending';
}
