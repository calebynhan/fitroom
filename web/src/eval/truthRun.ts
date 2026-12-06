import { EMPTY_PROFILE, sizingBody, type Profile } from '../body/profile';
import { brandName, isOnePiece, productImage, type CatalogItem } from '../catalog/types';
import { hemLengthCm, pickSize, sizeAdvice, TOP_TAPER_CM } from '../fit/sizing';
import { bodyOf, type Body } from '../photos/body';
import { skinColouredHex } from '../tryon/composite';
import { loadGarmentPhoto } from '../tryon/garment';
import { lockTopHem, type TopWidth } from '../tryon/hemLock';
import { lockHemlineImage, type HemlineShape } from '../tryon/hemlineLock';
import { LOCKED_SHAPES } from '../tryon/hemShown';
import { dressPass } from '../tryon/pass';
import { garmentUrl, runSpace } from '../tryon/space';
import { SHORT_SLEEVE_CM } from '../tryon/sleeveLock';
import { measureWorn, type TruthCase, type TruthShape, type TruthSize, type Worn } from './truth';

export interface TruthPerson {
  id: string;
  heightCm: number;
  weightKg: number;
  sizing?: 'men' | 'women';
  chestCm?: number;
  waistCm?: number;
  hipsCm?: number;
  inseamCm?: number;
}

export interface TruthInput {
  person: TruthPerson;
  base: string;
  item: CatalogItem;
  color: string;
  fits: string | null;
  tryon: string;
  photos: Record<string, string>;
}

const BODY_WAIT_MS = 20_000;
const HEMLINES: ReadonlySet<string> = new Set(['dress', 'skirt', 'shorts']);

export function truthShape(item: CatalogItem): TruthShape {
  if (item.shape === 'dress' || item.shape === 'skirt' || item.shape === 'shorts' || item.shape === 'pants') return item.shape;
  return 'top';
}

function profileOf(p: TruthPerson): Profile {
  return { ...EMPTY_PROFILE, sizing: p.sizing ?? 'men', heightCm: p.heightCm, weightKg: p.weightKg, chestCm: p.chestCm ?? null, waistCm: p.waistCm ?? null, hipsCm: p.hipsCm ?? null, inseamCm: p.inseamCm ?? null };
}

async function landmarks(src: string): Promise<Body | null> {
  return Promise.race([bodyOf(src), new Promise<null>((resolve) => setTimeout(() => resolve(null), BODY_WAIT_MS))]);
}

async function pixels(src: string): Promise<{ px: Uint8ClampedArray; w: number; h: number }> {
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

async function dataUrl(src: string): Promise<string> {
  if (src.startsWith('data:')) return src;
  const blob = await (await fetch(src)).blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error(`could not read ${src}`));
    reader.readAsDataURL(blob);
  });
}

async function measure(src: string, statureCm: number, shape: TruthShape): Promise<Worn & { landmarks: boolean }> {
  const url = await dataUrl(src);
  const body = await landmarks(url);
  if (!body) return { hemCm: null, widthCm: null, landmarks: false };
  const { px, w, h } = await pixels(url);
  return { ...measureWorn(px, w, h, body, statureCm, shape), landmarks: true };
}

function widthFor(item: CatalogItem, size: string, profile: Profile): TopWidth | undefined {
  const body = sizingBody(profile);
  const chart = body ? pickSize(item, body)?.chart : undefined;
  const chestCm = item.sizeChart?.[size]?.garment?.chestCm;
  const anchorChestCm = chart ? item.sizeChart?.[chart]?.garment?.chestCm : undefined;
  if (!body || !chestCm || !anchorChestCm) return undefined;
  return { body: { chestCm: body.chestCm, waistCm: body.waistCm, hipsCm: body.hipsCm }, garment: { chestCm, taperCm: TOP_TAPER_CM[item.fit] ?? TOP_TAPER_CM.regular }, anchorChestCm };
}

async function shownAt(input: TruthInput, size: string, body: Body, profile: Profile): Promise<{ image: string; lock: string }> {
  const { item, tryon, base, person } = input;
  const spec = item.sizeChart?.[size];
  if (LOCKED_SHAPES.has(item.shape)) {
    const lengthCm = spec?.garment?.lengthCm ?? spec?.lengthCm;
    if (!lengthCm) return { image: tryon, lock: 'as drawn: no length on the chart' };
    const sleeve = spec?.garment?.sleeveCm;
    const locked = await lockTopHem(tryon, base, body, person.heightCm, lengthCm, tryon, sleeve !== undefined && sleeve < SHORT_SLEEVE_CM ? sleeve : undefined, widthFor(item, size, profile));
    if ('skipped' in locked) return { image: tryon, lock: `as drawn: ${locked.skipped}` };
    return { image: locked.image, lock: [locked.hem ? `hem ${locked.movedCm} cm` : `hem as drawn (${locked.hemSkip})`, locked.sleeves ? 'sleeves' : '', locked.widthCm !== null ? `sides ${locked.widthCm} cm` : ''].filter(Boolean).join(', ') };
  }
  if (HEMLINES.has(item.shape)) {
    const length = hemLengthCm(item, size);
    if (!length) return { image: tryon, lock: 'as drawn: no length on the chart' };
    const inseam = sizingBody(profile)?.inseamCm;
    const locked = await lockHemlineImage(tryon, base, tryon, body, { shape: item.shape as HemlineShape, statureCm: person.heightCm, lengthCm: length.cm, ...(item.shape === 'shorts' && inseam ? { bodyInseamCm: inseam } : {}) });
    return 'skipped' in locked ? { image: tryon, lock: `as drawn: ${locked.skipped}` } : { image: locked.image, lock: `hem ${locked.movedCm} cm` };
  }
  return { image: tryon, lock: 'as drawn: not locked for this shape' };
}

export async function scoreTruth(input: TruthInput): Promise<TruthCase & { notes: string[] }> {
  const { item, person } = input;
  const profile = profileOf(person);
  const sizing = sizingBody(profile);
  const recommended = sizing ? (sizeAdvice(item, sizing)?.size ?? null) : null;
  const shape = truthShape(item);
  const notes: string[] = [];
  const base = await dataUrl(input.base);
  const body = await landmarks(base);
  if (!body) notes.push('no landmarks on the base photo: nothing locked');
  const sizes: TruthSize[] = [];
  for (const [size, photo] of Object.entries(input.photos)) {
    const real = await measure(photo, person.heightCm, shape);
    if (!real.landmarks) notes.push(`${size}: no landmarks on the real photo`);
    if (!body || !item.sizeChart?.[size]) {
      if (body) notes.push(`${size}: not a size on the chart (${Object.keys(item.sizeChart ?? {}).join(', ')})`);
      sizes.push({ size, real: { hemCm: real.hemCm, widthCm: real.widthCm }, shown: null, lock: 'not shown' });
      continue;
    }
    const shown = await shownAt({ ...input, base }, size, body, profile);
    const worn = await measure(shown.image, person.heightCm, shape);
    sizes.push({ size, real: { hemCm: real.hemCm, widthCm: real.widthCm }, shown: { hemCm: worn.hemCm, widthCm: worn.widthCm }, lock: shown.lock });
  }
  return { brand: brandName(item), item: `${item.name} (${item.id})`, person: person.id, fits: input.fits, recommended, sizes, notes };
}

export async function tryOnTruth(base: string, item: CatalogItem, color: string): Promise<string> {
  const photo = await dataUrl(base);
  const body = await landmarks(photo);
  const image = productImage(item, color);
  if (!image) throw new Error(`${item.name} has no photo in colour ${color}`);
  const alts = item.colors.find((c) => c.code === color)?.alts?.map(garmentUrl) ?? [];
  const hex = item.colors.find((c) => c.code === color)?.hex;
  const garment = await loadGarmentPhoto(garmentUrl(image), { alts, hex, top: item.slot === 'top' && !isOnePiece(item) });
  if (!garment) throw new Error(`${item.name}: the shop has no photo to try on`);
  const category = isOnePiece(item) ? 'one-pieces' : item.slot === 'top' ? 'tops' : 'bottoms';
  const pass = { blob: garment.blob, type: garment.type, category, skinTone: skinColouredHex(hex), hex, shape: item.shape, ...(category === 'bottoms' ? { keepOwnTop: true } : {}) } as const;
  const { image: shown } = await dressPass(photo, photo, body, pass, runSpace, () => undefined);
  return shown;
}
