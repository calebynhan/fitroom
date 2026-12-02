// Sharper results. The try-on model returns at most 576x864 and redraws only the clothes, so wherever it changed nothing
// (the head and hair, the legs under a new top, the wall beside the person, the floor) the shopper's own photo is used at
// full resolution, and the model's output only where the clothes changed. The model may have been shown only part of
// the photo (tryon/frame.ts): its result goes back into that box, fading to the photo at the box's inner edges. The changed region is found by comparing
// the two images, then made solid row by row: from the leftmost to the rightmost change in each row (smoothed over
// neighbouring rows, widened by a margin), between the first and last changed rows. Never pixel by pixel: dark pants
// over dark jeans barely differ in pixels, and a per-pixel blend mixed old and new garments. Inside the region the
// model's output is used whole, so the garment always comes from the model.

/**
 * Changed (3x3 mean of the largest channel difference). 24 covers a new garment solidly on the owner's photos; 40
 * left holes in it, 16 started catching sand and wall texture the model barely touched (tested 2026-11-11).
 */
export const CHANGED = 24;
/** A row counts as garment when this share of it changed (at least 3 px), for 3 rows running. */
const ROW_SHARE = 0.01;
/** Margins around the changed region and the width of the fade at its edge (shares of the width / height). */
const MARGIN = 0.012;
const SIDE_MARGIN = 0.03;
const FEATHER = 0.012;
/** Spans are smoothed over this share of the height, so the edge follows the body, not every fold. */
const SMOOTH = 0.03;
/** A change counts toward a row's span only where it's dense: this many of the 9 px around it changed. */
const DENSE = 5;
/** Nothing to gain when the region covers nearly the whole photo. */
const MAX_AREA = 0.95;
/** Unsharp mask on the enlarged model output: strength and radius (px of the photo). */
export const SHARPEN = { amount: 0.5, radius: 2 }; // 1.0 left halos at the shoulders (tested 2026-11-11)
/** Width of the fade back to the photo at a crop's inner edges (share of the result's height). */
const EDGE = 0.025;

/** 1 where the try-on changed the photo noticeably (3x3 mean of the largest channel difference over CHANGED). */
export function changedMask(before: Uint8ClampedArray, after: Uint8ClampedArray, width: number, height: number, threshold = CHANGED): Uint8Array {
  const diff = new Float32Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const k = i * 4;
    diff[i] = Math.max(Math.abs(before[k] - after[k]), Math.abs(before[k + 1] - after[k + 1]), Math.abs(before[k + 2] - after[k + 2]));
  }
  const mask = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) s += diff[(y + dy) * width + x + dx];
      if (s / 9 > threshold) mask[y * width + x] = 1;
    }
  }
  return mask;
}

/** Changed pixels per row. */
export function changedPerRow(before: Uint8ClampedArray, after: Uint8ClampedArray, width: number, height: number): number[] {
  return rowCounts(changedMask(before, after, width, height), width, height);
}

function rowCounts(mask: Uint8Array, width: number, height: number): number[] {
  const rows = new Array<number>(height).fill(0);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) rows[y] += mask[y * width + x];
  return rows;
}

const garmentRow = (rows: number[], y: number, need: number) => rows[y] >= need && rows[y + 1] >= need && rows[y + 2] >= need;

/** The first row of the new garment, as a share of the height, or null when nothing changed. */
export function garmentTop(rows: number[], width: number): number | null {
  const need = Math.max(3, Math.round(width * ROW_SHARE));
  for (let y = 0; y < rows.length - 2; y += 1) if (garmentRow(rows, y, need)) return y / rows.length;
  return null;
}

/** Where the garment changed the photo: per row, the span [left, right] in pixels, or null outside it. */
export interface Region {
  top: number;
  bottom: number;
  spans: ([number, number] | null)[];
}

/** The changed region, made solid (see the header), in the result's pixels; null when nothing changed. */
export function garmentRegion(mask: Uint8Array, width: number, height: number): Region | null {
  const rows = rowCounts(mask, width, height);
  const need = Math.max(3, Math.round(width * ROW_SHARE));
  let top = -1;
  let bottom = -1;
  for (let y = 0; y < height - 2; y += 1) if (garmentRow(rows, y, need)) { top = y; break; }
  for (let y = height - 3; y >= 0; y -= 1) if (garmentRow(rows, y, need)) { bottom = y + 2; break; }
  if (top < 0 || bottom < top) return null;

  // dense changes only, so stray specks far from the body don't stretch a row's span
  const dense = (x: number, y: number) => {
    let n = 0;
    for (let dy = -1; dy <= 1; dy += 1) {
      const yy = y + dy;
      if (yy < 0 || yy >= height) continue;
      for (let dx = -1; dx <= 1; dx += 1) {
        const xx = x + dx;
        if (xx >= 0 && xx < width) n += mask[yy * width + xx];
      }
    }
    return n >= DENSE;
  };
  const raw: ([number, number] | null)[] = new Array(height).fill(null);
  for (let y = top; y <= bottom; y += 1) {
    if (rows[y] < need) continue;
    let left = -1;
    let right = -1;
    for (let x = 0; x < width; x += 1) if (mask[y * width + x] && dense(x, y)) { left = x; break; }
    for (let x = width - 1; x >= 0; x -= 1) if (mask[y * width + x] && dense(x, y)) { right = x; break; }
    if (left >= 0 && right >= left) raw[y] = [left, right];
  }

  // smooth over neighbouring rows (widest wins), which also fills short runs of rows inside the garment where little
  // changed (dark over dark); a longer run with no change at all (the legs between a new top's hem and shoes the model
  // nudged) stays out of the region: the model left it as it was, so the photo shows the same thing, sharper
  const k = Math.max(2, Math.round(height * SMOOTH));
  const margin = Math.round(width * SIDE_MARGIN);
  const spans: ([number, number] | null)[] = new Array(height).fill(null);
  for (let y = top; y <= bottom; y += 1) {
    let left = Infinity;
    let right = -Infinity;
    for (let j = Math.max(top, y - k); j <= Math.min(bottom, y + k); j += 1) {
      const s = raw[j];
      if (s) {
        left = Math.min(left, s[0]);
        right = Math.max(right, s[1]);
      }
    }
    spans[y] = Number.isFinite(left) ? [Math.max(0, left - margin), Math.min(width - 1, right + margin)] : null;
  }
  return { top, bottom, spans };
}

/**
 * How much of the model's output to use per pixel (0..1, row-major, result resolution): 1 inside the region, 0.5 at the
 * outer edge of its margin, 0 beyond, over FEATHER. Separable box blur, so it needs no canvas filter (Safari has none).
 */
export function regionAlpha(region: Region, width: number, height: number): Float32Array {
  const alpha = new Float32Array(width * height);
  const vMargin = Math.round(height * MARGIN);
  for (let y = 0; y < height; y += 1) {
    // rows above / below the region take the nearest span, so the margin keeps the garment's width
    const src = y < region.top ? region.top : y > region.bottom ? region.bottom : y;
    if (y < region.top - vMargin || y > region.bottom + vMargin) continue;
    const span = region.spans[src];
    if (!span) continue;
    for (let x = span[0]; x <= span[1]; x += 1) alpha[y * width + x] = 1;
  }
  const r = Math.max(1, Math.round((FEATHER * height) / 2));
  return boxBlur(boxBlur(alpha, width, height, r), width, height, r);
}

function boxBlur(src: Float32Array, width: number, height: number, r: number): Float32Array {
  const tmp = new Float32Array(width * height);
  const out = new Float32Array(width * height);
  const n = 2 * r + 1;
  for (let y = 0; y < height; y += 1) {
    let s = 0;
    for (let x = -r; x <= r; x += 1) s += src[y * width + Math.min(width - 1, Math.max(0, x))];
    for (let x = 0; x < width; x += 1) {
      tmp[y * width + x] = s / n;
      s += src[y * width + Math.min(width - 1, x + r + 1)] - src[y * width + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < width; x += 1) {
    let s = 0;
    for (let y = -r; y <= r; y += 1) s += tmp[Math.min(height - 1, Math.max(0, y)) * width + x];
    for (let y = 0; y < height; y += 1) {
      out[y * width + x] = s / n;
      s += tmp[Math.min(height - 1, y + r + 1) * width + x] - tmp[Math.max(0, y - r) * width + x];
    }
  }
  return out;
}

/** Bounding box of alpha > 0, scaled to the photo's pixels and clamped to them (null when empty). */
export function alphaBox(
  alpha: Float32Array,
  width: number,
  height: number,
  photoWidth: number,
  photoHeight: number,
): { x: number; y: number; w: number; h: number } | null {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (alpha[y * width + x] <= 0) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  if (x1 < 0) return null;
  // separate scales: sameFraming allows a 1% aspect difference
  const sx = photoWidth / width;
  const sy = photoHeight / height;
  const x = Math.min(photoWidth - 1, Math.floor(x0 * sx));
  const y = Math.min(photoHeight - 1, Math.floor(y0 * sy));
  return { x, y, w: Math.min(photoWidth, Math.ceil((x1 + 1) * sx)) - x, h: Math.min(photoHeight, Math.ceil((y1 + 1) * sy)) - y };
}

/**
 * Unsharp mask on RGB, in place: v + amount * (v - blur(v)), blur = box blur of `radius` twice (roughly Gaussian).
 * The model's output is enlarged ~1.8x to the photo's size; this brings its edges closer to the sharp photo around it.
 */
export function unsharp(data: Uint8ClampedArray, width: number, height: number, radius: number, amount: number): void {
  if (amount <= 0 || radius < 1) return;
  const channel = new Float32Array(width * height);
  for (let c = 0; c < 3; c += 1) {
    for (let i = 0; i < width * height; i += 1) channel[i] = data[i * 4 + c];
    const blurred = boxBlur(boxBlur(channel, width, height, radius), width, height, radius);
    for (let i = 0; i < width * height; i += 1) data[i * 4 + c] = channel[i] + amount * (channel[i] - blurred[i]);
  }
}

/**
 * Skin (YCbCr box, Chai & Ngan 1999): covers very light to very dark skin tones alike, which an RGB rule like
 * garment.ts's (tuned for detecting a model in product photos) does not. Y > 40 leaves out deep shadow.
 */
export function isSkin(r: number, g: number, b: number): boolean {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return y > 40 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173;
}

/** "#c0997c" -> skin-coloured? (a garment in a skin-like colour turns skin keeping off) */
export function skinColouredHex(hex: string | undefined): boolean {
  const m = hex?.match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  return m ? isSkin(parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)) : false;
}

/** Skin keeping: both images skin within this (largest channel difference), eroded 1 px, softened 1 px. */
const SKIN_DIFF = 48;

/**
 * 1 where both images show skin in the same place, nearly the same colour (0..1, softened): the model redraws hands, arms
 * and the neck a little softer, and this keeps the shopper's own. Only used when no new garment is skin-coloured, or an
 * old beige garment could pass for skin under a new beige one (the mixing that per-pixel blending caused).
 */
export function sameSkin(before: Uint8ClampedArray, after: Uint8ClampedArray, width: number, height: number): Float32Array {
  const skin = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const k = i * 4;
    if (!isSkin(before[k], before[k + 1], before[k + 2]) || !isSkin(after[k], after[k + 1], after[k + 2])) continue;
    const d = Math.max(Math.abs(before[k] - after[k]), Math.abs(before[k + 1] - after[k + 1]), Math.abs(before[k + 2] - after[k + 2]));
    if (d < SKIN_DIFF) skin[i] = 1;
  }
  // erode (never right at a sleeve's edge), then soften
  const eroded = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      if (skin[i] && skin[i - 1] && skin[i + 1] && skin[i - width] && skin[i + width]) eroded[i] = 1;
    }
  }
  return boxBlur(eroded, width, height, 1);
}

/** Same framing (the Space keeps the aspect ratio; anything else means it cropped and can't be lined up). */
export function sameFraming(a: { width: number; height: number }, b: { width: number; height: number }): boolean {
  return Math.abs(a.width / a.height - b.width / b.height) < 0.01;
}

function canvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  return [c, ctx];
}

async function decode(src: Blob | string): Promise<ImageBitmap> {
  const blob = typeof src === 'string' ? await (await fetch(src)).blob() : src;
  return createImageBitmap(blob);
}

/**
 * Sharpening for the model's output enlarged `scale` times: the full amount at the ~1.8x of a whole full-length photo,
 * less for the smaller enlargement of a crop, none when it isn't enlarged (sharpening then only exaggerates the model's
 * own grain and compression artefacts).
 */
export function sharpenAmount(scale: number): number {
  return SHARPEN.amount * Math.min(1, Math.max(0, (scale - 1) / 0.78));
}

/** Which sides of a crop lie inside the photo (a seam could show there), as opposed to on the photo's own edge. */
export interface InnerEdges {
  left: boolean;
  top: boolean;
  right: boolean;
  bottom: boolean;
}

/** Fades `alpha` (row-major) to 0 at the inner edges over `px` pixels (smoothstep), so a crop never shows a seam. */
export function edgeFade(alpha: Float32Array, width: number, height: number, inner: InnerEdges, px: number): void {
  if (px < 1 || !(inner.left || inner.top || inner.right || inner.bottom)) return;
  const ramp = (d: number) => {
    const t = Math.min(1, Math.max(0, d / px));
    return t * t * (3 - 2 * t);
  };
  for (let y = 0; y < height; y += 1) {
    const ry = (inner.top ? ramp(y) : 1) * (inner.bottom ? ramp(height - 1 - y) : 1);
    for (let x = 0; x < width; x += 1) {
      const rx = (inner.left ? ramp(x) : 1) * (inner.right ? ramp(width - 1 - x) : 1);
      alpha[y * width + x] *= rx * ry;
    }
  }
}

/** Where a pass's result goes: `box` of the photo (null = all of it) and which of its sides are inside the photo. */
export function placement(box: { x: number; y: number; w: number; h: number } | null, width: number, height: number) {
  const b = box ?? { x: 0, y: 0, w: width, h: height };
  return { box: b, inner: { left: b.x > 0, top: b.y > 0, right: b.x + b.w < width, bottom: b.y + b.h < height } };
}

/**
 * Where a pass must leave `base` as it is: given the part of `base` the model was shown (RGBA at the result's size,
 * `width` x `height`) and that part's box in `base`'s pixels, 1 per pixel to keep (row-major), or null for nowhere.
 */
export type KeepBase = (
  before: Uint8ClampedArray,
  width: number,
  height: number,
  box: { x: number; y: number; w: number; h: number },
  baseWidth: number,
  baseHeight: number,
) => Promise<Float32Array | null>;

/**
 * One try-on pass put into `base` (the photo, or the photo already wearing the earlier garments), at `base`'s own
 * resolution: the model's output where the clothes changed inside `box` (the part of `base` the model was shown; null =
 * all of it), `base` everywhere else. Each pass is compared with its own input, so the top on a photo keeps the first
 * pass's pixels when the bottoms are added. When the change can't be found (nothing changed, or the whole photo was
 * redrawn) the model's output is used for the whole box. Falls back to `fallback` (the model's result as is) only when
 * the images can't be drawn at all, or a whole-photo result came back in another shape. `options.keep`: where `base`
 * stays whatever the model drew (the top, in the trousers pass: tryon/keepTop.ts).
 */
export async function compositePass(
  base: string,
  result: Blob,
  box: { x: number; y: number; w: number; h: number } | null,
  fallback: string,
  options: { keepSkin?: boolean; keep?: KeepBase } = {},
): Promise<string> {
  let photo: ImageBitmap | null = null;
  let output: ImageBitmap | null = null;
  try {
    [photo, output] = await Promise.all([decode(base), decode(result)]);
    const OW = photo.width;
    const OH = photo.height;
    const W = output.width;
    const H = output.height;
    const { box: B, inner } = placement(box, OW, OH);
    const aligned = sameFraming({ width: W, height: H }, { width: B.w, height: B.h });
    if (!aligned && !box) return fallback;

    const [final, f] = canvas(OW, OH);
    f.drawImage(photo, 0, 0);
    try {
      let alpha: Float32Array | null = null;
      let skin: Float32Array | null = null;
      if (aligned) {
        const [, small] = canvas(W, H);
        small.imageSmoothingQuality = 'high';
        small.drawImage(photo, B.x, B.y, B.w, B.h, 0, 0, W, H);
        const [, out] = canvas(W, H);
        out.drawImage(output, 0, 0);
        const before = small.getImageData(0, 0, W, H).data;
        const after = out.getImageData(0, 0, W, H).data;
        const region = garmentRegion(changedMask(before, after, W, H), W, H);
        if (region) {
          alpha = regionAlpha(region, W, H);
          let area = 0;
          for (const a of alpha) area += a;
          if (area / (W * H) > MAX_AREA) alpha = null;
          else if (options.keepSkin !== false) skin = sameSkin(before, after, W, H);
        }
        // what an earlier pass drew stays (after the feathering, so its edge is exact; null = nothing to keep)
        const keep = options.keep;
        const kept = keep ? await Promise.resolve().then(() => keep(before, W, H, B, OW, OH)).catch(() => null) : null;
        if (kept && kept.length === W * H) {
          alpha ??= new Float32Array(W * H).fill(1);
          for (let i = 0; i < W * H; i += 1) alpha[i] *= 1 - kept[i];
        }
      }
      alpha ??= new Float32Array(W * H).fill(1);
      edgeFade(alpha, W, H, inner, Math.max(2, Math.round(EDGE * H)));

      // the model's output, enlarged into the box (sharpened by how much it was enlarged), masked by alpha
      const [layer, l] = canvas(B.w, B.h);
      l.imageSmoothingQuality = 'high';
      l.drawImage(output, 0, 0, B.w, B.h);
      const amount = sharpenAmount(B.w / W);
      const sharpen = amount > 0 ? alphaBox(alpha, W, H, B.w, B.h) : null;
      if (sharpen) {
        const pixels = l.getImageData(sharpen.x, sharpen.y, sharpen.w, sharpen.h);
        unsharp(pixels.data, sharpen.w, sharpen.h, SHARPEN.radius, amount);
        l.putImageData(pixels, sharpen.x, sharpen.y);
      }
      const [maskCanvas, m] = canvas(W, H);
      const mask = m.createImageData(W, H);
      for (let i = 0; i < W * H; i += 1) mask.data[i * 4 + 3] = Math.round(255 * alpha[i] * (1 - (skin?.[i] ?? 0)));
      m.putImageData(mask, 0, 0);
      l.globalCompositeOperation = 'destination-in';
      l.drawImage(maskCanvas, 0, 0, B.w, B.h);
      f.drawImage(layer, B.x, B.y);
    } catch (err: unknown) {
      // pixels unreadable (memory, a tainted canvas): the model's output over the whole box, still in place
      console.warn('[tryon] placed the model result without blending', err);
      f.drawImage(photo, 0, 0);
      f.drawImage(output, B.x, B.y, B.w, B.h);
    }
    return final.toDataURL('image/jpeg', 0.95);
  } catch (err: unknown) {
    console.warn('[tryon] kept the model result as is', err);
    return fallback;
  } finally {
    photo?.close();
    output?.close();
  }
}
