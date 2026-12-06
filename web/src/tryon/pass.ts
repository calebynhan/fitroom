import type { Body } from '../photos/body';
import { compositePass, GARMENT_TOL, garmentLooksLikeSkin, hexTone, SKIN_GARMENT_TOL, sameFraming, skinTone, type KeepBase, type Tone } from './composite';
import { cropImage, imageSize, personBox, type Box } from './frame';
import { bodyInBox, ownTopKeep, topKeep } from './keepTop';
import { cancelledError, type GarmentPhotoType, type SpaceStatus, type TryOnCategory, type TryOnRunner } from './space';

export async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type || 'image/webp'};base64,${btoa(binary)}`;
}

export async function frameFor(base: string, photo: string, body: Body | null, category: TryOnCategory): Promise<Box | null> {
  if (!body) return null;
  try {
    const [size, photoSize] = await Promise.all([imageSize(base), base === photo ? null : imageSize(photo)]);
    if (photoSize && !sameFraming(size, photoSize)) return null;
    return personBox(body, category, size.width, size.height);
  } catch {
    return null;
  }
}

export interface PassGarment {
  blob: Blob;
  type: GarmentPhotoType;
  category: TryOnCategory;
  skinTone?: boolean;
  hex?: string;
  keepTop?: boolean;
  keepFrom?: { photo: string; top: string };
  keepOwnTop?: boolean;
  shape?: string;
}

export function ownTopKeeper(body: Body): KeepBase {
  return async (before, width, height, box, baseWidth, baseHeight) => ownTopKeep(before, width, height, bodyInBox(body, box, baseWidth, baseHeight));
}

export const RESTORED_GAP = 24;

export function dropRestored(kept: Float32Array, shown: Uint8ClampedArray, primed: Uint8ClampedArray): void {
  for (let i = 0; i < kept.length; i += 1) {
    if (!kept[i]) continue;
    const k = i * 4;
    if (Math.max(Math.abs(shown[k] - primed[k]), Math.abs(shown[k + 1] - primed[k + 1]), Math.abs(shown[k + 2] - primed[k + 2])) > RESTORED_GAP) kept[i] = 0;
  }
}

export function topKeeper(photo: string, body: Body, wearing?: string): KeepBase {
  return async (before, width, height, box, baseWidth, baseHeight) => {
    const bitmap = await createImageBitmap(await (await fetch(photo)).blob());
    const worn = wearing ? await createImageBitmap(await (await fetch(wearing)).blob()) : null;
    try {
      if (!sameFraming({ width: bitmap.width, height: bitmap.height }, { width: baseWidth, height: baseHeight })) return null;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.imageSmoothingQuality = 'high';
      const sx = bitmap.width / baseWidth;
      const sy = bitmap.height / baseHeight;
      ctx.drawImage(bitmap, box.x * sx, box.y * sy, box.w * sx, box.h * sy, 0, 0, width, height);
      const photoPart = ctx.getImageData(0, 0, width, height).data;
      let wearingPart = before;
      if (worn) {
        if (!sameFraming({ width: worn.width, height: worn.height }, { width: baseWidth, height: baseHeight })) return null;
        const wx = worn.width / baseWidth;
        const wy = worn.height / baseHeight;
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(worn, box.x * wx, box.y * wy, box.w * wx, box.h * wy, 0, 0, width, height);
        wearingPart = ctx.getImageData(0, 0, width, height).data;
      }
      const inBox = bodyInBox(body, box, baseWidth, baseHeight);
      const kept = topKeep(photoPart, wearingPart, width, height, inBox) ?? ownTopKeep(wearingPart, width, height, inBox);
      if (kept && worn) dropRestored(kept, before, wearingPart);
      return kept;
    } finally {
      bitmap.close();
      worn?.close();
    }
  };
}

const TONE_POINTS = [0, 15, 16, 17, 18, 19, 20, 21, 22];
const TONE_VISIBLE = 0.5;
const TONE_RADIUS = 0.012;

export async function toneOf(photo: string, body: Body | null): Promise<Tone | null> {
  const points = body?.filter((p, i) => TONE_POINTS.includes(i) && p.v >= TONE_VISIBLE) ?? [];
  if (points.length === 0) return null;
  try {
    const bitmap = await createImageBitmap(await (await fetch(photo)).blob());
    try {
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0);
      const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
      return skinTone(data, bitmap.width, bitmap.height, points, Math.max(2, Math.round(TONE_RADIUS * bitmap.width)));
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

const REVEALING: ReadonlySet<string> = new Set(['shorts', 'skirt', 'dress']);

export function revealsLegs(shape: string | undefined): boolean {
  return REVEALING.has(shape ?? '');
}

export async function dressPass(
  base: string,
  photo: string,
  body: Body | null,
  garment: PassGarment,
  run: TryOnRunner,
  onStatus: (s: SpaceStatus) => void,
  signal?: AbortSignal,
): Promise<{ image: string; box: Box | null }> {
  let box = await frameFor(base, photo, body, garment.category);
  let person = box ? await cropImage(base, box).catch(() => null) : null;
  if (!person) {
    box = null;
    person = await (await fetch(base)).blob();
  }
  if (signal?.aborted) throw cancelledError();
  const result = await run(person, garment.blob, garment.category, garment.type, onStatus, signal);
  const from = garment.keepFrom;
  const keep = garment.keepTop && body && base !== photo ? (from ? topKeeper(from.photo, body, from.top) : topKeeper(photo, body)) : garment.keepOwnTop && body ? ownTopKeeper(body) : undefined;
  const measured = await toneOf(photo, body);
  const rgb = hexTone(garment.hex);
  const colour = rgb ? { rgb, tol: garmentLooksLikeSkin(garment.hex, measured) ? SKIN_GARMENT_TOL : GARMENT_TOL } : null;
  const skinLike = colour ? false : Boolean(garment.skinTone);
  const tone = skinLike ? null : measured;
  const image = await compositePass(base, result, box, await blobToDataUrl(result), { keepSkin: !skinLike, keep, tone, body, garment: colour, below: garment.category !== 'tops', reveals: revealsLegs(garment.shape), between: garment.shape === 'skirt' || garment.shape === 'dress' });
  return { image, box };
}
