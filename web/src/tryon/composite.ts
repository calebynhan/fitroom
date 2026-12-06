export const CHANGED = 24;
const ROW_SHARE = 0.01;
const MARGIN = 0.012;
const SIDE_MARGIN = 0.03;
const FEATHER = 0.012;
const SMOOTH = 0.03;
const DENSE = 5;
const MAX_AREA = 0.95;
export const SHARPEN = { amount: 0.5, radius: 2 };
const EDGE = 0.025;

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

export function changedPerRow(before: Uint8ClampedArray, after: Uint8ClampedArray, width: number, height: number): number[] {
  return rowCounts(changedMask(before, after, width, height), width, height);
}

function rowCounts(mask: Uint8Array, width: number, height: number): number[] {
  const rows = new Array<number>(height).fill(0);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) rows[y] += mask[y * width + x];
  return rows;
}

const garmentRow = (rows: number[], y: number, need: number) => rows[y] >= need && rows[y + 1] >= need && rows[y + 2] >= need;

export function garmentTop(rows: number[], width: number): number | null {
  const need = Math.max(3, Math.round(width * ROW_SHARE));
  for (let y = 0; y < rows.length - 2; y += 1) if (garmentRow(rows, y, need)) return y / rows.length;
  return null;
}

export interface Region {
  top: number;
  bottom: number;
  spans: ([number, number] | null)[];
}

export function garmentRegion(mask: Uint8Array, width: number, height: number): Region | null {
  const rows = rowCounts(mask, width, height);
  const need = Math.max(3, Math.round(width * ROW_SHARE));
  let top = -1;
  let bottom = -1;
  for (let y = 0; y < height - 2; y += 1) if (garmentRow(rows, y, need)) { top = y; break; }
  for (let y = height - 3; y >= 0; y -= 1) if (garmentRow(rows, y, need)) { bottom = y + 2; break; }
  if (top < 0 || bottom < top) return null;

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

export function regionAlpha(region: Region, width: number, height: number): Float32Array {
  const alpha = new Float32Array(width * height);
  const vMargin = Math.round(height * MARGIN);
  for (let y = 0; y < height; y += 1) {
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
  const sx = photoWidth / width;
  const sy = photoHeight / height;
  const x = Math.min(photoWidth - 1, Math.floor(x0 * sx));
  const y = Math.min(photoHeight - 1, Math.floor(y0 * sy));
  return { x, y, w: Math.min(photoWidth, Math.ceil((x1 + 1) * sx)) - x, h: Math.min(photoHeight, Math.ceil((y1 + 1) * sy)) - y };
}

export function unsharp(data: Uint8ClampedArray, width: number, height: number, radius: number, amount: number): void {
  if (amount <= 0 || radius < 1) return;
  const channel = new Float32Array(width * height);
  for (let c = 0; c < 3; c += 1) {
    for (let i = 0; i < width * height; i += 1) channel[i] = data[i * 4 + c];
    const blurred = boxBlur(boxBlur(channel, width, height, radius), width, height, radius);
    for (let i = 0; i < width * height; i += 1) data[i * 4 + c] = channel[i] + amount * (channel[i] - blurred[i]);
  }
}

export function isSkin(r: number, g: number, b: number): boolean {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return y > 40 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173;
}

export function skinColouredHex(hex: string | undefined): boolean {
  const m = hex?.match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  return m ? isSkin(parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)) : false;
}

const SKIN_DIFF = 48;

export function sameSkin(before: Uint8ClampedArray, after: Uint8ClampedArray, width: number, height: number): Float32Array {
  const skin = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const k = i * 4;
    if (!isSkin(before[k], before[k + 1], before[k + 2]) || !isSkin(after[k], after[k + 1], after[k + 2])) continue;
    const d = Math.max(Math.abs(before[k] - after[k]), Math.abs(before[k + 1] - after[k + 1]), Math.abs(before[k + 2] - after[k + 2]));
    if (d < SKIN_DIFF) skin[i] = 1;
  }
  const eroded = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      if (skin[i] && skin[i - 1] && skin[i + 1] && skin[i - width] && skin[i + width]) eroded[i] = 1;
    }
  }
  return boxBlur(eroded, width, height, 1);
}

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

export function sharpenAmount(scale: number): number {
  return SHARPEN.amount * Math.min(1, Math.max(0, (scale - 1) / 0.78));
}

export interface InnerEdges {
  left: boolean;
  top: boolean;
  right: boolean;
  bottom: boolean;
}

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

export function placement(box: { x: number; y: number; w: number; h: number } | null, width: number, height: number) {
  const b = box ?? { x: 0, y: 0, w: width, h: height };
  return { box: b, inner: { left: b.x > 0, top: b.y > 0, right: b.x + b.w < width, bottom: b.y + b.h < height } };
}

export type KeepBase = (
  before: Uint8ClampedArray,
  width: number,
  height: number,
  box: { x: number; y: number; w: number; h: number },
  baseWidth: number,
  baseHeight: number,
) => Promise<Float32Array | null>;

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
        const keep = options.keep;
        const kept = keep ? await Promise.resolve().then(() => keep(before, W, H, B, OW, OH)).catch(() => null) : null;
        if (kept && kept.length === W * H) {
          alpha ??= new Float32Array(W * H).fill(1);
          for (let i = 0; i < W * H; i += 1) alpha[i] *= 1 - kept[i];
        }
      }
      alpha ??= new Float32Array(W * H).fill(1);
      edgeFade(alpha, W, H, inner, Math.max(2, Math.round(EDGE * H)));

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
