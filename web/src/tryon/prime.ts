// Contrast priming (docs/accuracy-research.md N10): a dark top over trousers of its own colour has no hem the locks
// can read (hemLock.ts measureHem: what lies under it is the garment's colour), so the hem, sleeves and width stay as
// drawn. Before the top pass the shopper's trousers are lifted to grey, keeping their shading; the model draws the top
// over grey trousers, where its hem is plain; the locks read that photo; and the photo the shopper sees has their own
// trousers back wherever the new top isn't. The model draws the top the same over grey (1.7 of 255 inside it, N10).
import type { Body } from '../photos/body';
import { isSkin } from './composite';

const VISIBLE = 0.5;
/** A top is dark, and trousers are dark, when no channel of its colour is above this. */
const DARK = 90;
/** Trousers count as the top's colour within this (RGB) of it. */
const SAME = 70;
/**
 * Primed: v -> LIFT + GAIN * v per channel (black 30 -> 155, the shading kept). Mid grey, not white: lifted to near
 * white (110 + 2.4 v) the trousers ran on from a white tee in the photo, and the model drew the new top 2-4 cm longer
 * (the length leak, I1), which left the smallest sizes more than 8 cm from it.
 */
const LIFT = 125;
const GAIN = 1;
/** In the primed composite, a pixel at most this bright (max channel) is the new top; from TOP_TO up the trousers. */
const TOP_AT = 80;
const TOP_TO = 120;
/** Legs whose thigh strips are more than this share skin are bare (shorts, a skirt): nothing to lift. */
const SKIN_SHARE = 0.3;
/** In the primed composite, a pixel within this (max channel) of the lifted photo is one the model left alone. */
const LEFT_ALONE = 24;

const hexRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/**
 * The trousers' colour: the median of the strips along both thighs (hip -> knee landmarks), or null when unseen or
 * mostly skin (shorts: the median of denim and bare thigh read as dark trousers, and the legs were lifted to pink).
 */
function legColour(px: Uint8ClampedArray, w: number, h: number, body: Body): number[] | null {
  let skin = 0;
  const r: number[] = [];
  const g: number[] = [];
  const b: number[] = [];
  for (const [hip, knee] of [
    [23, 25],
    [24, 26],
  ]) {
    if (body[hip].v < VISIBLE || body[knee].v < VISIBLE) continue;
    for (let t = 0.2; t <= 0.8; t += 0.05) {
      const x = Math.round((body[hip].x + t * (body[knee].x - body[hip].x)) * w);
      const y = Math.round((body[hip].y + t * (body[knee].y - body[hip].y)) * h);
      for (let dx = -2; dx <= 2; dx += 1) {
        if (x + dx < 0 || x + dx >= w || y < 0 || y >= h) continue;
        const i = (y * w + x + dx) * 4;
        if (isSkin(px[i], px[i + 1], px[i + 2])) skin += 1;
        r.push(px[i]);
        g.push(px[i + 1]);
        b.push(px[i + 2]);
      }
    }
  }
  if (r.length < 20 || skin > SKIN_SHARE * r.length) return null;
  const med = (v: number[]) => v.sort((p, q) => p - q)[v.length >> 1];
  return [med(r), med(g), med(b)];
}

/**
 * Which pixels of the shopper's photo to lift (1) before a top pass in `topHex`, or null when the top isn't dark or
 * the trousers aren't its colour. From a little above the hips down, across the legs, the pixels near the trousers'
 * colour; the shopper's own top above stays (unless it is that colour too, and then only below the hips' line).
 */
export function primeMask(px: Uint8ClampedArray, w: number, h: number, body: Body | null, topHex: string | undefined): Uint8Array | null {
  if (!body || body.length < 33 || !topHex || !/^#[0-9a-f]{6}$/i.test(topHex)) return null;
  const top = hexRgb(topHex);
  if (Math.max(...top) > DARK) return null;
  if ([11, 12, 23, 24].some((i) => body[i].v < VISIBLE)) return null;
  const legs = legColour(px, w, h, body);
  if (!legs || Math.max(...legs) > DARK || Math.hypot(legs[0] - top[0], legs[1] - top[1], legs[2] - top[2]) > SAME) return null;
  const shY = ((body[11].y + body[12].y) / 2) * h;
  const hipY = ((body[23].y + body[24].y) / 2) * h;
  const len = hipY - shY;
  if (!(len > 10)) return null;
  const xs = [23, 24, 25, 26, 27, 28].filter((i) => body[i].v >= VISIBLE).map((i) => body[i].x * w);
  const x0 = Math.max(0, Math.floor(Math.min(...xs) - 0.3 * len));
  const x1 = Math.min(w - 1, Math.ceil(Math.max(...xs) + 0.3 * len));
  const y0 = Math.max(0, Math.round(hipY - 0.1 * len));
  const mask = new Uint8Array(w * h);
  let n = 0;
  for (let y = y0; y < h; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const i = (y * w + x) * 4;
      if (Math.max(px[i], px[i + 1], px[i + 2]) > DARK + 20) continue;
      if (Math.hypot(px[i] - legs[0], px[i + 1] - legs[1], px[i + 2] - legs[2]) > SAME) continue;
      if (isSkin(px[i], px[i + 1], px[i + 2])) continue; // a hand or a dark-skinned arm beside the trousers
      mask[y * w + x] = 1;
      n += 1;
    }
  }
  return n > 0.02 * w * h ? mask : null;
}

/** The photo with the masked pixels lifted to grey, their shading kept (RGBA, a copy). */
export function applyPrime(px: Uint8ClampedArray, mask: Uint8Array): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(px);
  for (let p = 0; p < mask.length; p += 1) {
    if (!mask[p]) continue;
    for (let k = 0; k < 3; k += 1) out[p * 4 + k] = LIFT + GAIN * px[p * 4 + k];
  }
  return out;
}

/**
 * The shopper's own trousers back: inside the mask, `primed` (the top pass on the primed photo, composited) keeps what
 * is dark (the new top drawn over the grey) and takes the photo's own pixels where it is bright (the grey, or the grey
 * redrawn by the model), blending over TOP_AT..TOP_TO, except skin (the try-on's). Outside the mask, `primed` as it is.
 */
export function restorePrimed(original: Uint8ClampedArray, primed: Uint8ClampedArray, mask: Uint8Array): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(primed);
  for (let p = 0; p < mask.length; p += 1) {
    if (!mask[p]) continue;
    const i = p * 4;
    // what the model left as it was given is the photo's own: lifted skin reads as skin, and a pale shin once stayed
    let alone = true;
    for (let k = 0; k < 3 && alone; k += 1) alone = Math.abs(primed[i + k] - (LIFT + GAIN * original[i + k])) <= LEFT_ALONE;
    if (alone) {
      for (let k = 0; k < 3; k += 1) out[i + k] = original[i + k];
      continue;
    }
    // skin stays as the try-on drew it: a hand beside the hips drawn a pixel or two off the photo's left a dark fringe
    // of the photo's trousers around it
    if (isSkin(primed[i], primed[i + 1], primed[i + 2])) continue;
    const t = Math.min(1, Math.max(0, (Math.max(primed[i], primed[i + 1], primed[i + 2]) - TOP_AT) / (TOP_TO - TOP_AT)));
    for (let k = 0; k < 3; k += 1) out[i + k] = primed[i + k] * (1 - t) + original[i + k] * t;
  }
  return out;
}

export interface Primed {
  /** The shopper's photo with the trousers lifted to grey (JPEG data URL, the photo's own size): what the top pass gets. */
  photo: string;
  /** The top pass on `photo`, composited, with the shopper's own trousers back: the photo they see. */
  restore: (composite: string) => Promise<string>;
}

async function pixelsOf(src: string): Promise<{ px: Uint8ClampedArray; w: number; h: number }> {
  const bitmap = await createImageBitmap(await (await fetch(src)).blob());
  try {
    const { width: w, height: h } = bitmap;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    ctx.drawImage(bitmap, 0, 0);
    return { px: ctx.getImageData(0, 0, w, h).data, w, h };
  } finally {
    bitmap.close();
  }
}

function encode(px: Uint8ClampedArray<ArrayBuffer>, w: number, h: number): string {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  ctx.putImageData(new ImageData(px, w, h), 0, 0);
  return c.toDataURL('image/jpeg', 0.95);
}

/**
 * `photo` primed for a top pass in `topHex` (`body`: its landmarks), or null when it needs none (the top isn't dark,
 * the trousers aren't its colour, no landmarks) or can't be drawn. Never throws.
 */
export async function primePhoto(photo: string, body: Body | null, topHex: string | undefined): Promise<Primed | null> {
  if (!body || !topHex) return null;
  try {
    const { px, w, h } = await pixelsOf(photo);
    const mask = primeMask(px, w, h, body, topHex);
    if (!mask) return null;
    return {
      photo: encode(applyPrime(px, mask), w, h),
      restore: async (composite) => {
        const done = await pixelsOf(composite);
        // a composite in another shape (a whole-photo result that came back resized) can't be lined up: shown as is
        if (done.w !== w || done.h !== h) throw new Error('primed composite in another size');
        return encode(restorePrimed(px, done.px, mask), w, h);
      },
    };
  } catch (err: unknown) {
    console.warn('[prime] not primed', err);
    return null;
  }
}
