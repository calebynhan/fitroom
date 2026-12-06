import { useEffect, useMemo, useRef, useState } from 'react';
import type { View } from '@api/look';
import { fitPrefs, sizingBody, type Profile } from '../body/profile';
import type { CatalogItem, Selection, Shape } from '../catalog/types';
import { hemLengthCm, pickSize, preferredSize, TOP_TAPER_CM } from '../fit/sizing';
import { trackHemLock } from '../analytics';
import { bodyOf, type Body } from '../photos/body';
import type { Look, ViewState } from '../state/looks';
import { useApp } from '../state/store';
import { lockTopHem, torsoCrop, type Crop, type SkipReason, type TopWidth } from './hemLock';
import { SHORT_SLEEVE_CM } from './sleeveLock';
import { lockHemlineImage, type HemlineShape, type HemlineSkip } from './hemlineLock';

export const HEM_LOCK = import.meta.env.VITE_HEM_LOCK !== '0';
export const SLEEVE_LOCK = import.meta.env.VITE_SLEEVE_LOCK !== '0';
export const WIDTH_LOCK = import.meta.env.VITE_WIDTH_LOCK !== '0';
export const HEMLINE_LOCK = import.meta.env.VITE_HEMLINE_LOCK !== '0';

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
  | { image: string; hem: boolean; hemSkip?: SkipReason; movedCm: number; sleeves: boolean; widthCm: number | null; shoulderCm: number | null; crop: Crop | null }
  | { skipped: SkipReason | 'error' };

export const LOCKED_SHAPES: ReadonlySet<Shape> = new Set<Shape>(['tee', 'sweater']);

export function topLengthUnknown(
  look: Look,
  view: View,
  state: ViewState,
  catalog: CatalogItem[],
  profile: Profile,
  outfitTop: Selection | null | undefined,
): string | null {
  if (!HEM_LOCK || view !== 'front' || state.kind !== 'done' || !state.top) return null;
  const shot = look.outfit?.top;
  if (!shot) return null;
  const selection = outfitTop && outfitTop.itemId === shot.itemId ? outfitTop : shot;
  const item = catalog.find((i) => i.id === selection.itemId);
  const body = sizingBody(profile);
  if (!item?.sizeChart || !body || !LOCKED_SHAPES.has(item.shape)) return null;
  const chosen = selection.size ?? preferredSize(item, body, fitPrefs(profile).top);
  const spec = chosen ? item.sizeChart[chosen] : undefined;
  if (!chosen || spec?.garment?.lengthCm || spec?.lengthCm) return null;
  return item.brand ?? 'UNIQLO';
}

export function drawnCaption(brand: string): string {
  return `hem as drawn: ${brand} gives no length`;
}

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
          ...(spec?.garment?.shoulderCm && chart && item.sizeChart[chart]?.garment?.shoulderCm
            ? { shoulderCm: spec.garment.shoulderCm, anchorShoulderCm: item.sizeChart[chart]!.garment!.shoulderCm }
            : {}),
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
  const width = wd ? `${wd.garment.chestCm}|${wd.anchorChestCm}|${wd.garment.taperCm}|${wd.body.chestCm}|${wd.body.waistCm}|${wd.body.hipsCm}|${wd.shoulderCm ?? ''}|${wd.anchorShoulderCm ?? ''}` : '';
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
              shoulderCm: lock.shoulderCm,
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

export interface HemlineShown {
  shape: HemlineShape;
  size: string;
  atAnkle: boolean;
}

export interface Shown {
  image: string;
  hemSize?: string;
  hem?: boolean;
  sleeves?: boolean;
  width?: boolean;
  hemline?: HemlineShown;
  drawn?: string;
}

export interface HemlineRequest {
  landmarksOf: string;
  photo: string;
  measureOn: string;
  shape: HemlineShape;
  statureCm: number;
  lengthCm: number;
  bodyInseamCm?: number;
  size: string;
}

export type HemlineResult = { image: string; shown: HemlineShown } | { skipped: HemlineSkip | 'error' };

export const HEMLINE_SHAPES: ReadonlySet<Shape> = new Set<Shape>(['dress', 'skirt', 'shorts']);

export function hemlineRequest(
  look: Look,
  view: View,
  state: ViewState,
  catalog: CatalogItem[],
  profile: Profile,
  outfit: { top?: Selection | null; bottom?: Selection | null },
  size?: string,
): HemlineRequest | null {
  if (!HEMLINE_LOCK || view !== 'front' || state.kind !== 'done' || !state.before) return null;
  const pick = (slot: 'top' | 'bottom') => {
    const shot = look.outfit?.[slot];
    if (!shot) return null;
    const current = outfit[slot];
    const selection = current && current.itemId === shot.itemId ? current : shot;
    const item = catalog.find((i) => i.id === selection.itemId);
    return item && HEMLINE_SHAPES.has(item.shape) ? { item, selection, slot } : null;
  };
  const top = pick('top');
  const chosen = top && top.item.shape === 'dress' ? top : pick('bottom');
  const body = sizingBody(profile);
  if (!chosen || !body) return null;
  const isDress = chosen.item.shape === 'dress';
  if (!isDress && (!state.top || state.top === state.image)) return null;
  const want = size ?? chosen.selection.size ?? preferredSize(chosen.item, body, fitPrefs(profile)[chosen.slot]);
  const lengthCm = want ? hemLengthCm(chosen.item, want)?.cm : undefined;
  if (!want || !lengthCm) return null;
  return {
    landmarksOf: state.before,
    photo: isDress ? state.before : state.top!,
    measureOn: state.image,
    shape: chosen.item.shape as HemlineShape,
    statureCm: body.heightCm,
    lengthCm,
    ...(chosen.item.shape === 'shorts' ? { bodyInseamCm: body.inseamCm } : {}),
    size: want,
  };
}

const hemlineResults = new Map<string, HemlineResult>();
const hemlineRunning = new Map<string, Promise<HemlineResult>>();

function hemlineKey(req: HemlineRequest, base: string): string {
  const id = (src: string) => {
    let n = ids.get(src);
    if (n === undefined) {
      n = nextId++;
      ids.set(src, n);
    }
    return n;
  };
  return `${id(base)}|${id(req.measureOn)}|${req.shape}|${req.lengthCm}|${req.statureCm}|${req.bodyInseamCm ?? ''}`;
}

export function hemlineNow(req: HemlineRequest, base: string): HemlineResult | undefined {
  return hemlineResults.get(hemlineKey(req, base));
}

export function hemlineFor(req: HemlineRequest, base: string): Promise<HemlineResult> {
  const key = hemlineKey(req, base);
  const known = hemlineResults.get(key);
  if (known) return Promise.resolve(known);
  let job = hemlineRunning.get(key);
  if (!job) {
    job = (async (): Promise<HemlineResult> => {
      try {
        const landmarks = await Promise.race([bodyOf(req.landmarksOf), new Promise<null>((resolve) => setTimeout(() => resolve(null), BODY_WAIT_MS))]);
        if (!landmarks) return { skipped: 'no landmarks' };
        const lock = await lockHemlineImage(base, req.photo, req.measureOn, landmarks, req);
        return 'skipped' in lock ? lock : { image: lock.image, shown: { shape: req.shape, size: req.size, atAnkle: lock.atAnkle } };
      } catch (err: unknown) {
        console.warn('[hemline] left as drawn', err);
        return { skipped: 'error' };
      }
    })().then((result) => {
      hemlineRunning.delete(key);
      hemlineResults.delete(key);
      hemlineResults.set(key, result);
      while (hemlineResults.size > MAX_RESULTS) hemlineResults.delete(hemlineResults.keys().next().value!);
      return result;
    });
    hemlineRunning.set(key, job);
  }
  return job;
}

export function hemlineCaption(h: HemlineShown, format: (size: string) => string = (x) => x): string {
  const what = h.shape === 'dress' ? 'dress hem' : h.shape === 'skirt' ? 'skirt hem' : 'shorts hem';
  return h.atAnkle ? `${what} at the ankle (size ${format(h.size)} reaches the floor)` : `${what} at size ${format(h.size)}`;
}

function withHemline(shown: Shown, result: HemlineResult | undefined): Shown {
  return result && 'image' in result ? { ...shown, image: result.image, hemline: result.shown } : shown;
}

export function lockedParts(shown: { hem?: boolean; sleeves?: boolean; width?: boolean }): string {
  const parts = [shown.hem !== false && 'hem', shown.sleeves && 'sleeves', shown.width && 'width'].filter(Boolean) as string[];
  if (parts.length <= 1) return parts[0] ?? 'hem';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function partsOf(result: { hem: boolean; sleeves: boolean; widthCm: number | null; shoulderCm: number | null }): Pick<Shown, 'hem' | 'sleeves' | 'width'> {
  return { hem: result.hem, sleeves: result.sleeves, width: result.widthCm !== null || result.shoulderCm !== null };
}

export function shownNow(look: Look, view: View, state: ViewState): Shown | null {
  if (state.kind !== 'done') return null;
  const { catalog, profile, outfit } = useApp.getState();
  const req = hemRequest(look, view, state, catalog, profile, outfit.top);
  const result = req ? hemResultNow(req) : undefined;
  const drawn = req ? null : topLengthUnknown(look, view, state, catalog, profile, outfit.top);
  const shown: Shown = req && result && 'image' in result ? { image: result.image, hemSize: req.size, ...partsOf(result) } : { image: state.image, ...(drawn ? { drawn } : {}) };
  const line = hemlineRequest(look, view, state, catalog, profile, outfit);
  return line ? withHemline(shown, hemlineNow(line, shown.image)) : shown;
}

function useHemline(req: HemlineRequest | null, base: string | undefined): HemlineResult | undefined {
  const [settled, setSettled] = useState<{ req: HemlineRequest; base: string; result: HemlineResult } | null>(null);
  const known = (req && base ? hemlineNow(req, base) : undefined) ?? (settled && settled.req === req && settled.base === base ? settled.result : undefined);
  const missing = Boolean(req && base) && !known;
  useEffect(() => {
    if (!req || !base || !missing) return;
    let live = true;
    void hemlineFor(req, base).then((result) => live && setSettled({ req, base, result }));
    return () => {
      live = false;
    };
  }, [req, base, missing]);
  return known;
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
  const outfitBottom = useApp((s) => s.outfit.bottom);
  const req = useMemo(() => (state ? hemRequest(look, view, state, catalog, profile, outfitTop) : null), [look, view, state, catalog, profile, outfitTop]);
  const line = useMemo(
    () => (state ? hemlineRequest(look, view, state, catalog, profile, { top: outfitTop, bottom: outfitBottom }) : null),
    [look, view, state, catalog, profile, outfitTop, outfitBottom],
  );
  const drawn = useMemo(() => (state && !req ? topLengthUnknown(look, view, state, catalog, profile, outfitTop) : null), [look, view, state, req, catalog, profile, outfitTop]);
  const result = useHemResult(req, true);
  const topReady = !req || Boolean(result);
  const topImage = state?.kind === 'done' ? (req && result && 'image' in result ? result.image : state.image) : undefined;
  const lineResult = useHemline(topReady ? line : null, topImage);
  const last = useRef<{ base: string; shown: Shown } | null>(null);
  if (!state || state.kind !== 'done') return null;
  let shown: Shown;
  const lineReady = !line || Boolean(lineResult);
  if (topReady && lineReady) {
    const top: Shown = req && result && 'image' in result ? { image: result.image, hemSize: req.size, ...partsOf(result) } : { image: state.image, ...(drawn ? { drawn } : {}) };
    shown = withHemline(top, lineResult);
  } else if ((req || line) && last.current?.base === state.image) shown = last.current.shown;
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
