// The try-on photo as the shopper sees it: the top's hem moved to where the size they'd buy ends on them (hemLock.ts).
// Done when the photo is shown, not in the GPU pass: the size isn't part of the look (changing it keeps the photo), so
// a different size is a new remap in a fraction of a second and costs no GPU time. The hem is read on the photo
// wearing only the top (shoot.ts keeps it as `top`) and moved on the finished one. Front photos only (the calibration
// is front-on); anything the lock can't read safely stays as the model drew it. VITE_HEM_LOCK=0 turns it off.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { View } from '@api/look';
import { fitPrefs, sizingBody, type Profile } from '../body/profile';
import type { CatalogItem, Selection } from '../catalog/types';
import { pickSize, preferredSize, TOP_TAPER_CM } from '../fit/sizing';
import { trackHemLock } from '../analytics';
import { bodyOf, type Body } from '../photos/body';
import type { Look, ViewState } from '../state/looks';
import { useApp } from '../state/store';
import { lockTopHem, torsoCrop, type Crop, type SkipReason, type TopWidth } from './hemLock';
import { SHORT_SLEEVE_CM } from './sleeveLock';

export const HEM_LOCK = import.meta.env.VITE_HEM_LOCK !== '0';
/** Short sleeves at the size's length too (tryon/sleeveLock.ts); VITE_SLEEVE_LOCK=0 leaves sleeves as drawn. */
export const SLEEVE_LOCK = import.meta.env.VITE_SLEEVE_LOCK !== '0';
/** The top's sides at the size too (tryon/widthLock.ts); VITE_WIDTH_LOCK=0 leaves the width as drawn. */
export const WIDTH_LOCK = import.meta.env.VITE_WIDTH_LOCK !== '0';

export interface HemRequest {
  /** The finished photo, the photo wearing only the top, and the shopper's own photo they were made from. */
  image: string;
  top: string;
  photo: string;
  statureCm: number;
  /** Body length of the top in `size`, from UNIQLO's chart. */
  lengthCm: number;
  /** Its sleeve length from the centre back, when the chart gives one (short sleeves are moved to it). */
  sleeveCm?: number;
  /** What the sides need (body, the size's garment chest, the chart size's), when the chart has garment chests. */
  width?: TopWidth;
  size: string;
}

/**
 * `hem`, `sleeves`: those were set at the size; `widthCm`: the sides moved by that much each (null = as drawn). `crop`:
 * the part of the photo that shows the top's length (the side-by-side size comparison shows only that).
 */
export type HemResult =
  | { image: string; hem: boolean; hemSkip?: SkipReason; movedCm: number; sleeves: boolean; widthCm: number | null; crop: Crop | null }
  | { skipped: SkipReason | 'error' };

/**
 * What to lock for `view` of `look`, or null when there's nothing to lock: not the front photo, no top in it, no height
 * and weight, no length for the size. The size is the one the shopper would buy now: their hand-picked size, else the
 * recommended one (as the size panel shows), for the top in the photo; or `size`, any size of that top (the comparison).
 * `sleeves: false` asks for the hem alone (the comparison, when one of its two sizes can't have its sleeves set).
 */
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
  // the same top still on screen: its current size (a size change keeps the photo); else the one it was shot with
  const selection = outfitTop && outfitTop.itemId === shot.itemId ? outfitTop : shot;
  const item = catalog.find((i) => i.id === selection.itemId);
  const body = sizingBody(profile);
  if (!item?.sizeChart || !body) return null;
  const chosen = size ?? selection.size ?? preferredSize(item, body, fitPrefs(profile).top);
  const spec = chosen ? item.sizeChart[chosen] : undefined;
  const lengthCm = spec?.garment?.lengthCm ?? spec?.lengthCm;
  if (!chosen || !lengthCm) return null;
  // short sleeves only: a long sleeve in the request would only make a second cache entry for the same photo
  const sleeveCm = SLEEVE_LOCK && sleeves ? spec?.garment?.sleeveCm : undefined;
  const short = sleeveCm !== undefined && sleeveCm < SHORT_SLEEVE_CM;
  // the try-on draws the top as it fits (it knows no size): taken as the chart size, the sides of any other size move
  // by the difference (widthLock.ts planWidth)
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

/** Results per finished photo (by a small id: the photos are long data URLs), per length and height. */
const ids = new Map<string, number>();
let nextId = 0;
const results = new Map<string, HemResult>();
const running = new Map<string, Promise<HemResult>>();
const MAX_PHOTOS = 12;
/** Locked photos are ~0.5 MB each: keep the last few dozen (photos x sizes tried), oldest out first. */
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

/** The result already worked out for `req`, if any (synchronous: the photo shows locked from its first frame). */
export function hemResultNow(req: HemRequest): HemResult | undefined {
  const key = keyOf(req);
  const result = results.get(key);
  if (result) remember(key, result); // in use: the last to be dropped
  return result;
}

/** How long a lock asked for by the page waits for the photo's landmarks (a first visit downloads the pose model). */
const BODY_WAIT_MS = 15_000;

/**
 * Works out the lock for `req` once (concurrent callers share it). `body`: the photo's landmarks, if already known.
 * `track`: count it in analytics (the size the shopper would buy; the comparison size isn't counted).
 */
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
          transient = body === null || waited; // not found in time: not remembered, the next ask tries again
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
        // a photo with only its sides set counts as a skipped hem (the hem's read rate stays the hem's), with its width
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

/**
 * Waits up to `ms` for the lock (shoot.ts, before showing a new photo, so its hem doesn't jump), or until `signal`
 * aborts (Cancel, the photos changed). Never rejects.
 */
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
  /** The size the photo shows (its hem, sleeves or width), when anything was set at it. */
  hemSize?: string;
  /** Which parts show that size: the hem's length, the sleeves' length, the width. */
  hem?: boolean;
  sleeves?: boolean;
  width?: boolean;
}

/**
 * "hem at size S", "hem and sleeves at size S", "hem, sleeves and width at size S", "width at size S": what the photo
 * shows of the size (the size goes after it). `hem` defaults to true (the hem alone, as before the width lock).
 */
export function lockedParts(shown: { hem?: boolean; sleeves?: boolean; width?: boolean }): string {
  const parts = [shown.hem !== false && 'hem', shown.sleeves && 'sleeves', shown.width && 'width'].filter(Boolean) as string[];
  if (parts.length <= 1) return parts[0] ?? 'hem';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** The parts of a lock result that show the size, for Shown. */
function partsOf(result: { hem: boolean; sleeves: boolean; widthCm: number | null }): Pick<Shown, 'hem' | 'sleeves' | 'width'> {
  return { hem: result.hem, sleeves: result.sleeves, width: result.widthCm !== null };
}

/** The photo to show for a finished view right now: locked when the result is ready, else as the model drew it. */
export function shownNow(look: Look, view: View, state: ViewState): Shown | null {
  if (state.kind !== 'done') return null;
  const { catalog, profile, outfit } = useApp.getState();
  const req = hemRequest(look, view, state, catalog, profile, outfit.top);
  const result = req ? hemResultNow(req) : undefined;
  // the size comes from the request, not the cached result: two sizes of the same length share one result
  return req && result && 'image' in result ? { image: result.image, hemSize: req.size, ...partsOf(result) } : { image: state.image };
}

/**
 * The result for `req`, worked out when it isn't known. The hook keeps the result it was given, so a cache eviction
 * or a result that isn't remembered (landmarks not found in time) can't leave it waiting for ever.
 */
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

/**
 * shownNow as a hook: works the lock out when it isn't known yet and shows it when it is. Meanwhile (a size or height
 * change, ~0.2 s) the photo last shown for the same finished photo stays, so the hem doesn't flick back to the drawn one.
 */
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
  else if (req && last.current?.base === state.image) shown = last.current.shown; // still working the new one out
  else shown = { image: state.image };
  last.current = { base: state.image, shown };
  return shown;
}

/**
 * The front photo of `look` with the top's hem at `size` (any size of the top in the photo), for the side-by-side
 * size comparison: one try-on, every size. Null = nothing to lock (no top, no height, no length for the size);
 * 'pending' while it is worked out (~0.2 s). `sleeves: false` = the hem alone. Not counted in analytics.
 */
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
