// The photo side of `npm run eval`, run in a browser page on vite dev (web/e2e/eval.mjs), on one of the verify fixtures
// (e2e/lib/fixtures.mjs): the shopper's photo and a finished try-on of it from the real Space (the black Crew Neck
// T-Shirt, and on the seated one the beige Ultra Stretch Pants too). Scores them with eval/metrics.ts, and measures "size
// up looks roomier" through the shipped top lock (hem, sleeves, width) with landmarks found on the device, as the app
// shows the photo; and, when asked, the width lock on a drawn standing photo whose sides can be seen (eval/widthScene.ts).
import { EMPTY_PROFILE, sizingBody } from '../body/profile';
import { parseCatalog, type CatalogItem } from '../catalog/types';
import { chartSizes, pickSize, sizeAdvice, TOP_TAPER_CM } from '../fit/sizing';
import { bodyOf, type Body } from '../photos/body';
import { garmentOf, lockTopHem, type TopWidth } from '../tryon/hemLock';
import { SHORT_SLEEVE_CM } from '../tryon/sleeveLock';
import { scoreTryOn, type TryOnScores } from './metrics';
import { chestWidthCm, roomier, type Roomier } from './roomier';
import { drawnWidthEval, type DrawnWidthEval } from './widthScene';

export interface PhotoEvalInput {
  /** The shopper's photo and the finished try-on (same size), as URLs on this origin. */
  person: string;
  result: string;
  top: { name: string; colour: string };
  /** The bottoms in the try-on; absent when it is a top pass alone (the trousers are the photo's own). */
  bottom?: { name: string; colour: string };
  heightCm: number;
  weightKg: number;
  /** Also run the drawn standing photo (once per eval, with the first fixture). */
  drawn?: boolean;
}

interface Pixels {
  px: Uint8ClampedArray;
  w: number;
  h: number;
}

/** The top as shown at one size: the hem lock's photo, or the try-on as drawn when the lock left it (and why). */
export interface ShownAt {
  size: string;
  lock: string;
  /** The top's width across the chest in the photo as shown (cm), or null when it can't be read. */
  widthCm: number | null;
  /** What the top lock set at this size: the hem, both short sleeves, the sides (cm each; 0 = the chart size's width already). */
  hem: boolean;
  sleeves: boolean;
  sidesCm: number | null;
}

export interface PhotoEval {
  width: number;
  height: number;
  landmarks: boolean;
  /** The whole try-on against the top's colour: aboveGarment = identity drift above it, colourDE = the top's colour. */
  top: TryOnScores;
  /** The try-on with the top's own pixels put back, against the bottoms' colour (null without landmarks or bottoms). */
  bottom: TryOnScores | null;
  roomier: (Roomier & { pick: ShownAt; up: ShownAt }) | { unmeasured: string; pick?: ShownAt; up?: ShownAt };
  /** The width lock on a drawn standing photo whose sides can be seen (when `drawn` was asked for). */
  drawn?: DrawnWidthEval;
}

async function pixelsOf(src: string): Promise<Pixels> {
  const bmp = await createImageBitmap(await (await fetch(src)).blob());
  try {
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0);
    return { px: ctx.getImageData(0, 0, bmp.width, bmp.height).data, w: bmp.width, h: bmp.height };
  } finally {
    bmp.close();
  }
}

async function dataUrlOf(src: string): Promise<string> {
  const blob = await (await fetch(src)).blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error(`could not read ${src}`));
    reader.readAsDataURL(blob);
  });
}

/** The product's colour as a plain swatch (catalog.json's colour, from UNIQLO's chip): what colourDE is measured against. */
function swatch(item: CatalogItem, colour: string): { px: Uint8ClampedArray; width: number; height: number; fabric: [number, number, number, number] } {
  const hex = item.colors.find((c) => c.name.toLowerCase() === colour.toLowerCase())?.hex;
  if (!hex) throw new Error(`${item.name} has no colour ${colour} in catalog.json`);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const px = new Uint8ClampedArray(4 * 4 * 4);
  for (let i = 0; i < 16; i += 1) px.set([r, g, b, 255], i * 4);
  return { px, width: 4, height: 4, fabric: [0, 0, 1, 1] };
}

function itemNamed(items: CatalogItem[], name: string): CatalogItem {
  const item = items.find((i) => i.name === name);
  if (!item) throw new Error(`no "${name}" in catalog.json`);
  return item;
}

/** The try-on with the top's own pixels (as hemLock.garmentOf finds them) put back to the photo: only the bottoms' change left. */
function withoutTop(person: Pixels, result: Pixels, body: Body): Uint8ClampedArray | null {
  const isTop = garmentOf(person.px, result.px, person.w, person.h, body);
  if (!isTop) return null;
  const out = new Uint8ClampedArray(result.px);
  for (let y = 0; y < person.h; y += 1) {
    for (let x = 0; x < person.w; x += 1) {
      if (!isTop(x, y)) continue;
      const i = (y * person.w + x) * 4;
      out.set(person.px.subarray(i, i + 4), i);
    }
  }
  return out;
}

/** What the sides of `size` need, as hemShown.ts hemRequest builds it: the chart size is what the try-on shows. */
function widthFor(item: CatalogItem, size: string, input: PhotoEvalInput): TopWidth | undefined {
  const body = sizingBody({ ...EMPTY_PROFILE, heightCm: input.heightCm, weightKg: input.weightKg });
  const chart = body ? pickSize(item, body)?.chart : undefined;
  const chestCm = item.sizeChart?.[size]?.garment?.chestCm;
  const anchorChestCm = chart ? item.sizeChart?.[chart]?.garment?.chestCm : undefined;
  if (!body || !chestCm || !anchorChestCm) return undefined;
  return { body: { chestCm: body.chestCm, waistCm: body.waistCm, hipsCm: body.hipsCm }, garment: { chestCm, taperCm: TOP_TAPER_CM[item.fit] ?? TOP_TAPER_CM.regular }, anchorChestCm };
}

/** The top at `size` as the app would show it: locked to the size's length, short sleeves and width, or as drawn. */
async function shownAt(item: CatalogItem, size: string, input: PhotoEvalInput, person: Pixels, body: Body): Promise<ShownAt> {
  const spec = item.sizeChart?.[size];
  const lengthCm = spec?.garment?.lengthCm ?? spec?.lengthCm;
  if (!lengthCm) return { size, lock: 'no length on the chart', widthCm: null, hem: false, sleeves: false, sidesCm: null };
  const sleeve = spec?.garment?.sleeveCm;
  const sleeveCm = sleeve !== undefined && sleeve < SHORT_SLEEVE_CM ? sleeve : undefined;
  const locked = await lockTopHem(input.result, input.person, body, input.heightCm, lengthCm, input.result, sleeveCm, widthFor(item, size, input));
  const lock =
    'skipped' in locked
      ? `top lock: as drawn, ${locked.skipped}`
      : [
          locked.hem ? `hem moved ${locked.movedCm} cm${locked.sleeves ? ', sleeves too' : ''}` : 'hem as drawn',
          locked.widthCm !== null ? `sides ${locked.widthCm} cm` : `sides as drawn, ${locked.widthSkip ?? 'no width'}`,
        ].join('; ');
  const shown = await pixelsOf('skipped' in locked ? input.result : locked.image);
  const set = 'skipped' in locked ? { hem: false, sleeves: false, sidesCm: null } : { hem: locked.hem, sleeves: locked.sleeves, sidesCm: locked.widthCm };
  return { size, lock, widthCm: chestWidthCm(person.px, shown.px, shown.w, shown.h, body, input.heightCm), ...set };
}

async function sizeUp(input: PhotoEvalInput, items: CatalogItem[], person: Pixels, body: Body | null): Promise<PhotoEval['roomier']> {
  if (!body) return { unmeasured: 'no landmarks on the photo' };
  const item = itemNamed(items, input.top.name);
  const advice = sizeAdvice(item, sizingBody({ ...EMPTY_PROFILE, heightCm: input.heightCm, weightKg: input.weightKg })!);
  const sizes = chartSizes(item);
  const up = advice ? sizes[sizes.indexOf(advice.size) + 1] : undefined;
  if (!advice || !up) return { unmeasured: `no size above ${advice?.size ?? 'the pick'}` };
  const [atPick, atUp] = [await shownAt(item, advice.size, input, person, body), await shownAt(item, up, input, person, body)];
  const [chestPick, chestUp] = [advice.size, up].map((s) => item.sizeChart?.[s]?.garment?.chestCm);
  if (atPick.widthCm === null || atUp.widthCm === null) return { unmeasured: 'no top on the chest in the photo', pick: atPick, up: atUp };
  if (!chestPick || !chestUp) return { unmeasured: `no garment chest for ${advice.size} or ${up} on the chart`, pick: atPick, up: atUp };
  return { ...roomier(atPick.widthCm, atUp.widthCm, chestPick, chestUp), pick: atPick, up: atUp };
}

export async function photoEval(input: PhotoEvalInput): Promise<PhotoEval> {
  const res = await fetch('/catalog.json');
  if (!res.ok) throw new Error(`catalog.json: HTTP ${res.status}`);
  const items = parseCatalog(await res.json());
  const [person, result] = await Promise.all([pixelsOf(input.person), pixelsOf(input.result)]);
  if (person.w !== result.w || person.h !== result.h) throw new Error(`the try-on is ${result.w}x${result.h}, the photo ${person.w}x${person.h}`);
  const body = await bodyOf(await dataUrlOf(input.person));
  const top = scoreTryOn(person.px, result.px, person.w, person.h, swatch(itemNamed(items, input.top.name), input.top.colour));
  const rest = body && input.bottom ? withoutTop(person, result, body) : null;
  const bottom = rest && input.bottom ? scoreTryOn(person.px, rest, person.w, person.h, swatch(itemNamed(items, input.bottom.name), input.bottom.colour)) : null;
  const scores = { width: person.w, height: person.h, landmarks: Boolean(body), top, bottom, roomier: await sizeUp(input, items, person, body) };
  return input.drawn ? { ...scores, drawn: drawnWidthEval() } : scores;
}
