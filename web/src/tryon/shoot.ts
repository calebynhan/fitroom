import type { View } from '@api/look';
import { admit, billingOff, lookId, release, type Ticket } from '../account/gate';
import { outcomeOf, trackTryOn } from '../analytics';
import { recordPass, recordQuota } from './allowance';
import { colorLabel, isOnePiece, productImage, type Shape, type Slot } from '../catalog/types';
import type { LookCaption } from '../look/request';
import { exclusive } from '../look/shoot';
import { doneCount, useLooks, type Look, type ViewState } from '../state/looks';
import { useApp } from '../state/store';
import { bodyOf, keepBodies, prefetchBody, type Body } from '../photos/body';
import { skinColouredHex } from './composite';
import { loadGarmentPhoto, type GarmentPhoto } from './garment';
import { hemRequest, LOCKED_SHAPES, warmHemLock } from './hemShown';
import { dressPass } from './pass';
import { prepareTop } from './presetHem';
import { cancelledError, describeStatus, garmentUrl, METERED, PASS_MS, runSpace, SpaceError, warmUp, within, type TryOnCategory, type TryOnRunner } from './space';

type AppSnapshot = Pick<ReturnType<typeof useApp.getState>, 'catalog' | 'outfit' | 'photos' | 'photoVersion'>;

export interface TryOnGarment {
  slot: Slot;
  shape: Shape;
  name: string;
  category: TryOnCategory;
  image: string;
  alts?: string[];
  skinTone?: boolean;
  hex?: string;
}

export type TryOnInput =
  | {
      ready: true;
      key: string;
      caption: LookCaption;
      order: View[];
      photos: Partial<Record<View, string>>;
      garments: TryOnGarment[];
      version: number;
    }
  | { ready: false; missing: string[] };
type Ready = Extract<TryOnInput, { ready: true }>;

export function tryOnInput(state: AppSnapshot): TryOnInput {
  const garments: TryOnGarment[] = [];
  const top = state.outfit.top && state.catalog.find((i) => i.id === state.outfit.top!.itemId);
  const dress = !!top && isOnePiece(top);
  for (const slot of ['top', 'bottom'] as const) {
    if (slot === 'bottom' && dress) continue;
    const selection = state.outfit[slot];
    const item = selection && state.catalog.find((i) => i.id === selection.itemId);
    const image = item && selection ? productImage(item, selection.colorCode) : undefined;
    if (!item || !selection || !image) continue;
    garments.push({
      slot,
      shape: item.shape,
      name: `${item.name} in ${colorLabel(item, selection.colorCode)}`,
      category: isOnePiece(item) ? 'one-pieces' : slot === 'top' ? 'tops' : 'bottoms',
      image: garmentUrl(image),
      alts: item.colors.find((c) => c.code === selection.colorCode)?.alts?.map(garmentUrl),
      skinTone: skinColouredHex(item.colors.find((c) => c.code === selection.colorCode)?.hex),
      hex: item.colors.find((c) => c.code === selection.colorCode)?.hex,
    });
  }
  const missing: string[] = [];
  if (!state.photos.front) missing.push('front photo');
  if (garments.length === 0) missing.push('something to wear');
  if (missing.length || !state.photos.front) return { ready: false, missing };

  const photos: Partial<Record<View, string>> = { front: state.photos.front.dataUrl };
  if (state.photos.side) photos.side = state.photos.side.dataUrl;
  const order: View[] = ['front'];
  const caption: LookCaption = {
    top: garments.find((g) => g.slot === 'top')?.name ?? null,
    bottom: garments.find((g) => g.slot === 'bottom')?.name ?? null,
    meta: 'Free try-on · your own photo',
  };
  const key = JSON.stringify({ engine: 'space', v: state.photoVersion, garments: garments.map((g) => [g.slot, g.image]) });
  return { ready: true, key, caption, order, photos, garments, version: state.photoVersion };
}

const inputs = new Map<string, Ready>();
const passes = new Map<string, string>();
const MAX_PASSES = 16;
const passKey = (version: number, view: View, garments: TryOnGarment[]) => [version, view, ...garments.map((g) => g.image)].join('|');

const primedTops = new Map<string, { photo: string; top: string }>();

function keepPass(key: string, image: string, primed?: { photo: string; top: string }): void {
  passes.delete(key);
  passes.set(key, image);
  if (primed) primedTops.set(key, primed);
  else primedTops.delete(key);
  while (passes.size > MAX_PASSES) passes.delete(passes.keys().next().value!);
  for (const k of primedTops.keys()) if (!passes.has(k)) primedTops.delete(k);
}

function reusable(input: Ready, view: View): number {
  for (let n = input.garments.length; n > 0; n -= 1) if (passes.has(passKey(input.version, view, input.garments.slice(0, n)))) return n;
  return 0;
}

export function forgetPasses(): void {
  passes.clear();
  primedTops.clear();
}

export function passesNeeded(input: Ready, views: View[] = input.order): number {
  return views.reduce((sum, view) => sum + input.garments.length - reusable(input, view), 0);
}
const garmentPhotos = new Map<string, Promise<GarmentPhoto>>();

const BODY_WAIT_MS = 15_000;
const HEM_BODY_WAIT_MS = 2000;
let findBody: (photo: string) => Promise<Body | null> = bodyOf;
export function setBodyFinder(find: (photo: string) => Promise<Body | null>): void {
  findBody = find;
}

function bodyFor(photo: string): Promise<Body | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), BODY_WAIT_MS);
    findBody(photo).then(
      (body) => {
        clearTimeout(timer);
        resolve(body);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

let running: { controller: AbortController; version: number } | null = null;
const GARMENT_WAIT_MS = 20_000;
const PHOTOS_CHANGED: ViewState = { kind: 'error', message: 'Stopped: your photos changed.', detail: null, retryable: false };

export function cancelTryOn(): void {
  running?.controller.abort();
}

useApp.subscribe((state, prev) => {
  if (state.photoVersion === prev.photoVersion) return;
  const freeEngine = import.meta.env.VITE_PHOTO_ENGINE !== 'openai';
  const browser = typeof window !== 'undefined' && !import.meta.env.VITEST;
  if (freeEngine && state.photos.front && !prev.photos.front && browser) void warmUp();
  if (freeEngine && browser) {
    keepBodies([state.photos.front?.dataUrl, state.photos.side?.dataUrl].filter((p): p is string => Boolean(p)));
    if (state.photos.front && state.photos.front.dataUrl !== prev.photos.front?.dataUrl) prefetchBody(state.photos.front.dataUrl);
  }
  for (const [key, input] of inputs) if (input.version !== state.photoVersion) inputs.delete(key);
  for (const key of passes.keys()) if (!key.startsWith(`${state.photoVersion}|`)) passes.delete(key);
  for (const key of primedTops.keys()) if (!passes.has(key)) primedTops.delete(key);
  if (running && running.version !== state.photoVersion) running.controller.abort();
});

export function canRetryTryOn(key: string): boolean {
  return inputs.get(key)?.version === useApp.getState().photoVersion;
}

function garmentPhoto(url: string, alts: string[] = [], hex?: string, top = false): Promise<GarmentPhoto> {
  const cacheKey = `${url}|${hex ?? ''}|${top}`;
  let photo = garmentPhotos.get(cacheKey);
  if (!photo) {
    photo = loadGarmentPhoto(url, { alts, hex, top }).then(
      (p) => {
        if (!p) throw new SpaceError("The shop has no photo of this item to try on.", false, false, url);
        return p;
      },
      (err: unknown) => {
        throw new SpaceError("Couldn't load the product photo. Check your connection and try again.", true, false, err instanceof Error ? err.message : null);
      },
    );
    photo.catch(() => garmentPhotos.delete(cacheKey));
    garmentPhotos.set(cacheKey, photo);
  }
  return photo;
}

function rethrowCancel(err: unknown): null {
  if (err instanceof SpaceError && err.cancelled) throw err;
  return null;
}

function asSpaceError(err: unknown): SpaceError {
  if (err instanceof SpaceError) return err;
  console.error('[tryon] unexpected failure', err);
  return new SpaceError('Something went wrong with the try-on. Try again.', true, false, err instanceof Error ? err.message : null);
}

interface Stop {
  quota: boolean;
  cancelled: boolean;
}

async function shootView(key: string, view: View, input: Ready, run: TryOnRunner, signal: AbortSignal): Promise<Stop> {
  const looks = useLooks.getState();
  const previous = looks.looks[key]?.views[view];
  const startedAt = Date.now();
  const reused = reusable(input, view);
  const expectedMs = PASS_MS * Math.max(1, input.garments.length - reused);
  const working = (status: string) => looks.setView(key, view, { kind: 'working', startedAt, expectedMs, status });
  working(reused ? 'Picking up where you left off…' : 'Sending your photo…');
  const photo = input.photos[view]!;
  let base = reused ? passes.get(passKey(input.version, view, input.garments.slice(0, reused)))! : photo;
  let worn: string[] = input.garments.slice(0, reused).map((g) => g.slot);
  const topFirst = input.garments[0]?.slot === 'top';
  const topKey = passKey(input.version, view, input.garments.slice(0, 1));
  let primedTop = topFirst && reused > 0 ? primedTops.get(topKey) : undefined;
  let top: string | undefined = topFirst && reused > 0 ? (primedTop?.top ?? passes.get(topKey)) : undefined;
  const body = bodyFor(photo);
  let found: Body | null | undefined;
  try {
    for (const [i, garment] of input.garments.entries()) {
      if (i < reused) continue;
      const g = await within(garmentPhoto(garment.image, garment.alts, garment.hex, garment.category === 'tops'), GARMENT_WAIT_MS, signal, () => new SpaceError("Couldn't load the product photo. Try again.", true));
      const landmarks = await within(body, BODY_WAIT_MS + 1000, signal, () => new Error('no body')).catch(rethrowCancel);
      found = landmarks;
      const keepTop = view === 'front' && garment.category === 'bottoms' && top !== undefined;
      const pass = { blob: g.blob, type: g.type, category: garment.category, skinTone: garment.skinTone, hex: garment.hex, shape: garment.shape, keepTop, keepOwnTop: view === 'front' && garment.category === 'bottoms' && top === undefined, ...(keepTop && primedTop ? { keepFrom: primedTop } : {}) };
      const primed = view === 'front' && i === 0 && topFirst && LOCKED_SHAPES.has(garment.shape) ? await prepareTop(photo, landmarks, garment.hex) : null;
      if (signal.aborted) throw cancelledError();
      const made = (await dressPass(primed?.photo ?? base, primed?.photo ?? photo, landmarks, pass, run, (s) => working(describeStatus(s)), signal)).image;
      if (METERED) recordPass();
      if (primed) primedTop = { photo: primed.photo, top: made };
      base = primed ? await primed.restore(made) : made;
      keepPass(passKey(input.version, view, input.garments.slice(0, i + 1)), base, i === 0 && primed ? primedTop : undefined);
      if (i === 0 && topFirst) top = primed ? made : base;
      worn = [...worn, garment.slot];
    }
    const done = { kind: 'done' as const, image: base, before: photo, ...(top ? { top } : {}), ...(top && primedTop ? { topBefore: primedTop.photo } : {}) };
    found ??= top && !signal.aborted ? await Promise.race([body, new Promise<null>((r) => setTimeout(() => r(null), HEM_BODY_WAIT_MS))]) : null;
    await warmHem(key, view, done, found, signal);
    if (input.version !== useApp.getState().photoVersion) throw cancelledError();
    looks.setView(key, view, done);
    trackTryOn('ok', view, input.garments.length, startedAt, undefined, reused);
    return { quota: false, cancelled: false };
  } catch (err: unknown) {
    const e = asSpaceError(err);
    const outcome = outcomeOf(e);
    if (e.quota && METERED) recordQuota();
    trackTryOn(worn.length > 0 && !e.cancelled ? 'partial' : outcome, view, input.garments.length, startedAt, outcome, reused);
    const stop = { quota: e.quota, cancelled: e.cancelled };
    if (signal.aborted && running?.version !== useApp.getState().photoVersion) {
      looks.setView(key, view, PHOTOS_CHANGED);
      return stop;
    }
    if (worn.length > 0) {
      const missingNames = input.garments.filter((g) => !worn.includes(g.slot)).map((g) => g.name.split(' in ')[0]);
      const partial = { kind: 'done' as const, image: base, before: photo, ...(top ? { top } : {}), ...(top && primedTop ? { topBefore: primedTop.photo } : {}), note: `Without the ${missingNames.join(' and ')}: ${e.message}` };
      if (!e.cancelled) await warmHem(key, view, partial, found ?? null, signal);
      looks.setView(key, view, input.version === useApp.getState().photoVersion ? partial : PHOTOS_CHANGED);
    } else if (previous?.kind === 'done') {
      looks.setView(key, view, { ...previous, note: `${e.message} Your earlier photo is kept.` });
    } else {
      looks.setView(key, view, { kind: 'error', message: e.message, detail: e.detail, retryable: e.retryable });
    }
    return stop;
  }
}

async function warmHem(key: string, view: View, done: Extract<ViewState, { kind: 'done' }>, body: Body | null, signal: AbortSignal): Promise<void> {
  try {
    const look = useLooks.getState().looks[key];
    if (!look) return;
    const { catalog, profile, outfit } = useApp.getState();
    await warmHemLock(hemRequest(look, view, done, catalog, profile, outfit.top), body, undefined, signal);
  } catch (err: unknown) {
    console.warn('[hem] not warmed', err);
  }
}

async function shootViews(key: string, views: View[], input: Ready, run: TryOnRunner): Promise<void> {
  const controller = new AbortController();
  running = { controller, version: input.version };
  try {
    for (const [i, view] of views.entries()) {
      const stop = await shootView(key, view, input, run, controller.signal);
      if (!stop.quota && !stop.cancelled && !controller.signal.aborted) continue;
      const message = stop.quota
        ? "Not tried: Hugging Face's free GPU time for your connection is used up. It resets within a day."
        : 'Not tried: cancelled.';
      for (const rest of views.slice(i + 1)) {
        const before = useLooks.getState().looks[key]?.views[rest];
        if (before?.kind === 'done') continue;
        useLooks.getState().setView(key, rest, { kind: 'error', message, detail: null, retryable: input.version === useApp.getState().photoVersion });
      }
      return;
    }
  } finally {
    if (running?.controller === controller) running = null;
  }
}

export function tryOnLookId(input: Ready): Promise<string> {
  return lookId([input.photos.front ?? '', ...input.garments.map((g) => g.image)]);
}

async function ticketFor(input: Ready, views: View[]): Promise<Ticket | 'free' | null> {
  if (passesNeeded(input, views) === 0 || billingOff()) return 'free';
  return admit(await tryOnLookId(input));
}

async function stillCurrent(input: Ready, ticket: Ticket | 'free'): Promise<boolean> {
  if (input.version === useApp.getState().photoVersion) return true;
  if (ticket !== 'free') await release(ticket);
  return false;
}

async function settle(ticket: Ticket | 'free', key: string): Promise<void> {
  if (ticket !== 'free' && doneCount(useLooks.getState().looks[key]) === 0) await release(ticket);
}

export function makeTryOnLook(run: TryOnRunner = runSpace): Promise<void> {
  const input = tryOnInput(useApp.getState());
  if (!input.ready) return Promise.resolve();
  const { key } = input;
  return exclusive(key, async () => {
    const previous = useLooks.getState().looks[key];
    const order: View[] = previous?.order.includes('side') && input.photos.side ? [...input.order, 'side'] : input.order;
    const ticket = await ticketFor(input, order);
    if (!ticket || !(await stillCurrent(input, ticket))) return;
    inputs.set(key, input);
    const { top, bottom } = useApp.getState().outfit;
    useLooks.getState().start(key, input.caption, order, { ...(top ? { top } : {}), ...(bottom ? { bottom } : {}) });
    await shootViews(key, order, input, run);
    await settle(ticket, key);
    const look = useLooks.getState().looks[key];
    if (previous && doneCount(previous) > 0 && doneCount(look) === 0) {
      const failed = look?.views[order[0]];
      const reason = failed?.kind === 'error' ? failed.message : 'The new try-on failed.';
      useLooks.getState().restore(previous, `Couldn't redo this try-on: ${reason} Your earlier photos are kept.`);
    }
  });
}

export function retryTryOnView(key: string, view: View, run: TryOnRunner = runSpace): Promise<void> {
  const input = inputs.get(key);
  if (!input || !canRetryTryOn(key)) return Promise.resolve();
  return exclusive(key, async () => {
    const ticket = await ticketFor(input, [view]);
    if (!ticket || !(await stillCurrent(input, ticket))) return;
    await shootViews(key, [view], input, run);
    await settle(ticket, key);
  });
}

export function canAddSide(key: string): boolean {
  const input = inputs.get(key);
  const look = useLooks.getState().looks[key];
  return Boolean(input?.photos.side && look && !look.order.includes('side') && canRetryTryOn(key));
}

export function sidePasses(key: string): number {
  const input = inputs.get(key);
  return input ? passesNeeded(input, ['side']) : 0;
}

export function addSideView(key: string, run: TryOnRunner = runSpace): Promise<void> {
  const input = inputs.get(key);
  if (!input || !canAddSide(key)) return Promise.resolve();
  useLooks.getState().addView(key, 'side');
  return exclusive(key, () => shootViews(key, ['side'], input, run));
}

export function reachableLooks(looks: Record<string, Look>): Look[] {
  return Object.values(looks)
    .filter((l) => l.outfit && doneCount(l) > 0 && canRetryTryOn(l.key))
    .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
}
