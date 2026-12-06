// One try-on pass, the same for the app (shoot.ts) and the eval page: show the model the part of the photo it dresses
// (frame.ts), run it, and put its result back into the full-resolution photo (composite.ts). The result is the photo
// wearing the garment, which the next pass starts from.
import type { Body } from '../photos/body';
import { compositePass, sameFraming, type KeepBase } from './composite';
import { cropImage, imageSize, personBox, type Box } from './frame';
import { bodyInBox, topKeep } from './keepTop';
import { cancelledError, type GarmentPhotoType, type SpaceStatus, type TryOnCategory, type TryOnRunner } from './space';

/** Data URL of a result image (kept in memory like every photo; also what the Download link saves). */
export async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type || 'image/webp'};base64,${btoa(binary)}`;
}

/**
 * The part of `base` (the photo, maybe already wearing the top) to show the model for `category`, or null for all of
 * it. Landmarks come from the photo itself, so they only apply while `base` has the photo's shape.
 */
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
  /** The colour reads as skin: don't keep the shopper's skin in this pass, where the garment could pass for it. */
  skinTone?: boolean;
  /** `base` already wears the top and this pass must not redraw it (the trousers pass of a front photo: keepTop.ts). */
  keepTop?: boolean;
  /**
   * With keepTop, when the top pass ran on a primed photo (prime.ts): that photo and the top pass on it, where the top
   * is found (on `photo` and `base` the top lies over trousers of its own colour, with no hem to read). Same size as
   * `base`, whose top they share.
   */
  keepFrom?: { photo: string; top: string };
}

/**
 * For compositePass: keeps `base` wherever the top is that an earlier pass drew on `photo` (keepTop.ts). Compares the
 * part of the photo the model was shown with the same part of `base` (or of `wearing`: the top pass on a primed
 * `photo`, prime.ts). Any failure = keep nothing (the pass as before).
 */
export function topKeeper(photo: string, body: Body, wearing?: string): KeepBase {
  return async (before, width, height, box, baseWidth, baseHeight) => {
    const bitmap = await createImageBitmap(await (await fetch(photo)).blob());
    const worn = wearing ? await createImageBitmap(await (await fetch(wearing)).blob()) : null;
    try {
      // `base` must still be the photo's own framing: after a pass that came back in another shape the landmarks,
      // and the photo itself, no longer line up with it
      if (!sameFraming({ width: bitmap.width, height: bitmap.height }, { width: baseWidth, height: baseHeight })) return null;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.imageSmoothingQuality = 'high';
      // the same part of the photo, by shares: `base` has the photo's shape (frameFor), not always its exact pixels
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
      return topKeep(photoPart, wearingPart, width, height, bodyInBox(body, box, baseWidth, baseHeight));
    } finally {
      bitmap.close();
      worn?.close();
    }
  };
}

/**
 * `garment` on `base` (a data URL at the photo's resolution). `body`: landmarks of `photo` (null = send all of `base`).
 * Resolves to the new base and the box the model was shown; throws what the runner throws.
 */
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
  const keep = garment.keepTop && body && base !== photo ? (from ? topKeeper(from.photo, body, from.top) : topKeeper(photo, body)) : undefined;
  const image = await compositePass(base, result, box, await blobToDataUrl(result), { keepSkin: !garment.skinTone, keep });
  return { image, box };
}
