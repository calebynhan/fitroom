import { EMPTY_PROFILE, sizingBody } from '../body/profile';
import { parseCatalog, type CatalogItem } from '../catalog/types';
import { chartSizes, pickSize, sizeAdvice, TOP_TAPER_CM } from '../fit/sizing';
import { bodyOf, type Body } from '../photos/body';
import { garmentOf, lockTopHem, type TopWidth } from '../tryon/hemLock';
import { SHORT_SLEEVE_CM } from '../tryon/sleeveLock';
import { scoreTryOn, type TryOnScores } from './metrics';
import { chestWidthCm, roomier, type Roomier } from './roomier';
import { drawnHemlineEval, type DrawnHemlineEval } from './hemlineScene';
import { presetEval, type PresetEval } from './presetScene';
import { drawnWidthEval, type DrawnWidthEval } from './widthScene';

export interface PhotoEvalInput {
  person: string;
  result: string;
  top: { name: string; colour: string };
  bottom?: { name: string; colour: string };
  heightCm: number;
  weightKg: number;
  drawn?: boolean;
}

interface Pixels {
  px: Uint8ClampedArray;
  w: number;
  h: number;
}

export interface ShownAt {
  size: string;
  lock: string;
  widthCm: number | null;
  hem: boolean;
  sleeves: boolean;
  sidesCm: number | null;
}

export interface PhotoEval {
  width: number;
  height: number;
  landmarks: boolean;
  top: TryOnScores;
  bottom: TryOnScores | null;
  roomier: (Roomier & { pick: ShownAt; up: ShownAt }) | { unmeasured: string; pick?: ShownAt; up?: ShownAt };
  drawn?: DrawnWidthEval;
  hemline?: DrawnHemlineEval;
  preset: PresetEval | null;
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

function widthFor(item: CatalogItem, size: string, input: PhotoEvalInput): TopWidth | undefined {
  const body = sizingBody({ ...EMPTY_PROFILE, heightCm: input.heightCm, weightKg: input.weightKg });
  const chart = body ? pickSize(item, body)?.chart : undefined;
  const chestCm = item.sizeChart?.[size]?.garment?.chestCm;
  const anchorChestCm = chart ? item.sizeChart?.[chart]?.garment?.chestCm : undefined;
  if (!body || !chestCm || !anchorChestCm) return undefined;
  return { body: { chestCm: body.chestCm, waistCm: body.waistCm, hipsCm: body.hipsCm }, garment: { chestCm, taperCm: TOP_TAPER_CM[item.fit] ?? TOP_TAPER_CM.regular }, anchorChestCm, shoulderCm: item.sizeChart?.[size]?.garment?.shoulderCm, anchorShoulderCm: chart ? item.sizeChart?.[chart]?.garment?.shoulderCm : undefined };
}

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
  const scores = { width: person.w, height: person.h, landmarks: Boolean(body), top, bottom, roomier: await sizeUp(input, items, person, body), preset: body ? presetEval(person.px, person.w, person.h, body, input.heightCm) : null };
  return input.drawn ? { ...scores, drawn: drawnWidthEval(), hemline: drawnHemlineEval() } : scores;
}
