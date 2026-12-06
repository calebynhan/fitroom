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

export const GARMENT_TOL = 50;
export const SKIN_GARMENT_TOL = 80;

export interface GarmentColour {
  rgb: Tone;
  tol: number;
}

export function nearGarment(px: Uint8ClampedArray, k: number, garment: GarmentColour): boolean {
  const { rgb, tol } = garment;
  return Math.max(Math.abs(px[k] - rgb[0]), Math.abs(px[k + 1] - rgb[1]), Math.abs(px[k + 2] - rgb[2])) <= tol;
}

export function dropGarment(mask: Uint8Array | Float32Array, after: Uint8ClampedArray, n: number, garment: GarmentColour): void {
  for (let i = 0; i < n; i += 1) if (mask[i] && nearGarment(after, i * 4, garment)) mask[i] = 0;
}

export function hexTone(hex: string | undefined): Tone | null {
  const m = hex?.match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null;
}

const LIKE_TONE_LUMA = 40;
const LIKE_TONE_HUE_DEG = 15;

export function garmentLooksLikeSkin(hex: string | undefined, tone: Tone | null): boolean {
  if (!skinColouredHex(hex)) return false;
  if (!tone) return true;
  const m = hex!.match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i)!;
  const rgb = [1, 2, 3].map((i) => parseInt(m[i], 16)) as Tone;
  const luma = (c: Tone) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  return Math.abs(luma(rgb) - luma(tone)) <= LIKE_TONE_LUMA && hueGap(hueDeg(...rgb), hueDeg(...tone)) <= LIKE_TONE_HUE_DEG;
}

const SKIN_DIFF = 48;

export function sameSkin(before: Uint8ClampedArray, after: Uint8ClampedArray, width: number, height: number, tone: Tone | null = null): Float32Array {
  const skin = new Uint8Array(width * height);
  const minSaturation = tone ? TONE_SATURATION * saturation(...tone) : 0;
  for (let i = 0; i < width * height; i += 1) {
    const k = i * 4;
    if (!isSkin(before[k], before[k + 1], before[k + 2]) || !isSkin(after[k], after[k + 1], after[k + 2])) continue;
    if (saturation(before[k], before[k + 1], before[k + 2]) < minSaturation) continue;
    const d = Math.max(Math.abs(before[k] - after[k]), Math.abs(before[k + 1] - after[k + 1]), Math.abs(before[k + 2] - after[k + 2]));
    if (d < SKIN_DIFF) skin[i] = 1;
  }
  return erodeSoft(skin, width, height);
}

export type Tone = [number, number, number];

const DEEP_SKIN_Y = 15;
const TONE_HUE_DEG = 10;
const MODEL_HUE_DEG = 15;
const SMOOTH_SD = 14;
const SMOOTH_RADIUS = 2;
const TEXTURE_RADIUS = 6;
const TONE_SATURATION = 0.6;
const LIMB_VISIBLE = 0.5;
const LIMBS: [number, number, number][] = [
  [23, 25, 0.26], [25, 27, 0.2], [24, 26, 0.26], [26, 28, 0.2], [27, 31, 0.14], [28, 32, 0.14], [27, 29, 0.14], [28, 30, 0.14],
  [11, 13, 0.17], [13, 15, 0.15], [12, 14, 0.17], [14, 16, 0.15], [15, 19, 0.12], [16, 20, 0.12],
  [11, 12, 0.2], [23, 24, 0.2], [11, 23, 0.2], [12, 24, 0.2], [11, 24, 0.2], [12, 23, 0.2], [0, 11, 0.15], [0, 12, 0.15],
];
const MAJORITY_RADIUS = 2;
const MAJORITY_PASSES = 2;
const TONE_SAMPLE_MIN = 20;
const MODEL_SKIN_MIN = 0.015;
const TONE_GAIN = [0.3, 2] as const;
const TONE_GAIN_MIN_SHIFT = 0.06;

export function isSkinLike(r: number, g: number, b: number): boolean {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return y > DEEP_SKIN_Y && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173;
}

export function hueDeg(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

export function saturation(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  return max === 0 ? 0 : (max - Math.min(r, g, b)) / max;
}

const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

export function skinTone(data: Uint8ClampedArray, width: number, height: number, points: { x: number; y: number }[], radius: number): Tone | null {
  const channels: number[][] = [[], [], []];
  for (const p of points) {
    const cx = Math.round(p.x * width);
    const cy = Math.round(p.y * height);
    for (let y = Math.max(0, cy - radius); y <= Math.min(height - 1, cy + radius); y += 1) {
      for (let x = Math.max(0, cx - radius); x <= Math.min(width - 1, cx + radius); x += 1) {
        const k = (y * width + x) * 4;
        if (!isSkinLike(data[k], data[k + 1], data[k + 2])) continue;
        for (let c = 0; c < 3; c += 1) channels[c].push(data[k + c]);
      }
    }
  }
  if (channels[0].length < TONE_SAMPLE_MIN) return null;
  return channels.map((v) => v.sort((x, y) => x - y)[v.length >> 1]) as Tone;
}

export function limbMask(
  body: { x: number; y: number; v: number }[],
  photoWidth: number,
  photoHeight: number,
  box: { x: number; y: number; w: number; h: number },
  width: number,
  height: number,
): Uint8Array | null {
  const at = (i: number) => {
    const p = body[i];
    return p && p.v >= LIMB_VISIBLE ? { x: ((p.x * photoWidth - box.x) * width) / box.w, y: ((p.y * photoHeight - box.y) * height) / box.h } : null;
  };
  const [l, r] = [at(11), at(12)];
  if (!l || !r) return null;
  const shoulders = Math.hypot(l.x - r.x, l.y - r.y);
  if (shoulders < 2) return null;
  const mask = new Uint8Array(width * height);
  for (const [a, b, k] of LIMBS) {
    const p = at(a);
    const q = at(b);
    if (!p || !q) continue;
    const rad = k * shoulders;
    const x0 = Math.max(0, Math.floor(Math.min(p.x, q.x) - rad));
    const x1 = Math.min(width - 1, Math.ceil(Math.max(p.x, q.x) + rad));
    const y0 = Math.max(0, Math.floor(Math.min(p.y, q.y) - rad));
    const y1 = Math.min(height - 1, Math.ceil(Math.max(p.y, q.y) + rad));
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const len2 = dx * dx + dy * dy || 1;
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const t = Math.min(1, Math.max(0, ((x - p.x) * dx + (y - p.y) * dy) / len2));
        if (Math.hypot(x - p.x - t * dx, y - p.y - t * dy) <= rad) mask[y * width + x] = 1;
      }
    }
  }
  return mask;
}

export function ownSkin(before: Uint8ClampedArray, after: Uint8ClampedArray, width: number, height: number, tone: Tone, limbs: Uint8Array | null = null): Uint8Array {
  const hue = hueDeg(...tone);
  const own = new Uint8Array(width * height);
  const textured = texturedArea(after, width, height);
  const busy = texturedArea(before, width, height);
  const minSaturation = TONE_SATURATION * saturation(...tone);
  for (let i = 0; i < width * height; i += 1) {
    if (textured[i] || busy[i] || (limbs && !limbs[i])) continue;
    const k = i * 4;
    if (!isSkinLike(before[k], before[k + 1], before[k + 2]) || !isSkinLike(after[k], after[k + 1], after[k + 2])) continue;
    if (hueGap(hueDeg(before[k], before[k + 1], before[k + 2]), hue) > TONE_HUE_DEG) continue;
    if (saturation(before[k], before[k + 1], before[k + 2]) < minSaturation) continue;
    if (hueGap(hueDeg(after[k], after[k + 1], after[k + 2]), hue) <= MODEL_HUE_DEG) own[i] = 1;
  }
  let mask: Uint8Array = own;
  for (let pass = 0; pass < MAJORITY_PASSES; pass += 1) mask = majority(mask, width, height, MAJORITY_RADIUS);
  return mask;
}

const HEM_ROW_SHARE = 0.04;
const HEM_GAP = 0.03;
const HEM_CLEAR = 0.01;

export function hemRowOf(changed: Uint8Array, after: Uint8ClampedArray, width: number, height: number, garment: GarmentColour, limbs: Uint8Array | null = null): number | null {
  const need = Math.max(4, Math.round(HEM_ROW_SHARE * width));
  const gap = Math.max(3, Math.round(HEM_GAP * height));
  let last = -1;
  for (let y = 0; y < height; y += 1) {
    let n = 0;
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (changed[i] && (!limbs || limbs[i]) && nearGarment(after, i * 4, { rgb: garment.rgb, tol: GARMENT_TOL })) n += 1;
    }
    if (n >= need) last = y;
    else if (last >= 0 && y - last > gap) break;
  }
  return last >= 0 ? last : null;
}

const CENTRE_HALF = 0.01;
const CENTRE_SHARE = 0.5;

export function centreHemRow(
  changed: Uint8Array,
  after: Uint8ClampedArray,
  width: number,
  height: number,
  garment: GarmentColour,
  body: { x: number; y: number; v: number }[],
  photoWidth: number,
  photoHeight: number,
  box: { x: number; y: number; w: number; h: number },
): number | null {
  const at = (i: number) => {
    const p = body[i];
    return p ? { x: ((p.x * photoWidth - box.x) * width) / box.w, y: ((p.y * photoHeight - box.y) * height) / box.h } : null;
  };
  const pairs = [[23, 24], [25, 26], [27, 28]].map(([a, b]) => {
    const p = at(a);
    const q = at(b);
    return p && q ? { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } : null;
  });
  if (pairs.some((p) => p === null)) return null;
  const line = pairs as { x: number; y: number }[];
  const centre = (y: number) => {
    if (y <= line[0].y) return line[0].x;
    for (let i = 1; i < line.length; i += 1) {
      if (y <= line[i].y) return line[i - 1].x + ((line[i].x - line[i - 1].x) * (y - line[i - 1].y)) / Math.max(1e-6, line[i].y - line[i - 1].y);
    }
    return line[line.length - 1].x;
  };
  const half = Math.max(2, Math.round(CENTRE_HALF * width));
  const gap = Math.max(3, Math.round(HEM_GAP * height));
  let last = -1;
  for (let y = Math.max(0, Math.round(line[0].y)); y < height; y += 1) {
    const cx = Math.round(centre(y));
    let n = 0;
    let tried = 0;
    for (let x = Math.max(0, cx - half); x <= Math.min(width - 1, cx + half); x += 1) {
      tried += 1;
      const i = y * width + x;
      if (changed[i] && nearGarment(after, i * 4, { rgb: garment.rgb, tol: GARMENT_TOL })) n += 1;
    }
    if (tried > 0 && n >= CENTRE_SHARE * tried) last = y;
    else if (last >= 0 && y - last > gap) break;
  }
  return last >= 0 ? last : null;
}

const BARE_LEGS = 0.7;

export function bareLegsBelow(before: Uint8ClampedArray, width: number, height: number, hemRow: number, limbs: Uint8Array, tone: Tone): boolean {
  const hue = hueDeg(...tone);
  let skin = 0;
  let total = 0;
  for (let y = Math.min(height, Math.ceil(hemRow + HEM_CLEAR * height)); y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (!limbs[i]) continue;
      total += 1;
      const k = i * 4;
      if (isSkinLike(before[k], before[k + 1], before[k + 2]) && hueGap(hueDeg(before[k], before[k + 1], before[k + 2]), hue) <= 2 * TONE_HUE_DEG) skin += 1;
    }
  }
  return total > 0 && skin >= BARE_LEGS * total;
}

export function photoBelow(alpha: Float32Array, width: number, height: number, hemRow: number): void {
  const start = hemRow + HEM_CLEAR * height;
  const feather = Math.max(2, HEM_CLEAR * height);
  for (let y = Math.max(0, Math.floor(start)); y < height; y += 1) {
    const keep = Math.min(1, (y - start) / feather);
    if (keep <= 0) continue;
    for (let x = 0; x < width; x += 1) alpha[y * width + x] *= 1 - keep;
  }
}

export function texturedArea(data: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const spread = lumaSpread(data, width, height, SMOOTH_RADIUS);
  const rough = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i += 1) rough[i] = spread[i] > SMOOTH_SD ? 1 : 0;
  return majority(rough, width, height, TEXTURE_RADIUS);
}

export function lumaSpread(data: Uint8ClampedArray, width: number, height: number, radius: number): Float32Array {
  const W1 = width + 1;
  const sum = new Float64Array(W1 * (height + 1));
  const sq = new Float64Array(W1 * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let rs = 0;
    let rq = 0;
    for (let x = 0; x < width; x += 1) {
      const k = (y * width + x) * 4;
      const l = 0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2];
      rs += l;
      rq += l * l;
      sum[(y + 1) * W1 + x + 1] = sum[y * W1 + x + 1] + rs;
      sq[(y + 1) * W1 + x + 1] = sq[y * W1 + x + 1] + rq;
    }
  }
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const n = (y1 - y0) * (x1 - x0);
      const box = (t: Float64Array) => t[y1 * W1 + x1] - t[y0 * W1 + x1] - t[y1 * W1 + x0] + t[y0 * W1 + x0];
      const mean = box(sum) / n;
      out[y * width + x] = Math.sqrt(Math.max(0, box(sq) / n - mean * mean));
    }
  }
  return out;
}

export function majority(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const sat = new Int32Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let row = 0;
    for (let x = 0; x < width; x += 1) {
      row += mask[y * width + x];
      sat[(y + 1) * (width + 1) + x + 1] = sat[y * (width + 1) + x + 1] + row;
    }
  }
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const sum = sat[y1 * (width + 1) + x1] - sat[y0 * (width + 1) + x1] - sat[y1 * (width + 1) + x0] + sat[y0 * (width + 1) + x0];
      out[y * width + x] = 2 * sum > (y1 - y0) * (x1 - x0) ? 1 : 0;
    }
  }
  return out;
}

export function toneGains(after: Uint8ClampedArray, alpha: Float32Array, own: Uint8Array, width: number, height: number, tone: Tone, limbs: Uint8Array | null = null, garment: GarmentColour | null = null): Tone | null {
  const channels: number[][] = [[], [], []];
  const textured = texturedArea(after, width, height);
  for (let i = 0; i < width * height; i += 1) {
    if (alpha[i] < 0.5 || own[i] || textured[i] || (limbs && !limbs[i])) continue;
    const k = i * 4;
    if (!isSkin(after[k], after[k + 1], after[k + 2]) || (garment && nearGarment(after, k, garment))) continue;
    for (let c = 0; c < 3; c += 1) channels[c].push(after[k + c]);
  }
  if (channels[0].length < MODEL_SKIN_MIN * width * height) return null;
  const median = channels.map((v) => v.sort((x, y) => x - y)[v.length >> 1]);
  const gains = tone.map((t, c) => Math.min(TONE_GAIN[1], Math.max(TONE_GAIN[0], t / Math.max(1, median[c])))) as Tone;
  return gains.some((g) => Math.abs(g - 1) > TONE_GAIN_MIN_SHIFT) ? gains : null;
}

export function matchSkin(data: Uint8ClampedArray, gains: Tone, width = 0, height = 0, limbs?: { mask: Uint8Array; width: number; height: number }, garment: GarmentColour | null = null): void {
  const textured = width && height ? texturedArea(data, width, height) : null;
  const inside = (i: number) => {
    if (!limbs || !width) return true;
    const x = Math.min(limbs.width - 1, Math.floor(((i % width) * limbs.width) / width));
    const y = Math.min(limbs.height - 1, Math.floor((Math.floor(i / width) * limbs.height) / height));
    return limbs.mask[y * limbs.width + x] === 1;
  };
  for (let k = 0; k < data.length; k += 4) {
    if (textured?.[k >> 2] || !inside(k >> 2) || !isSkin(data[k], data[k + 1], data[k + 2]) || (garment && nearGarment(data, k, garment))) continue;
    const r = data[k] * gains[0];
    const g = data[k + 1] * gains[1];
    const b = data[k + 2] * gains[2];
    const fit = Math.min(1, 255 / Math.max(1, r, g, b));
    data[k] = r * fit;
    data[k + 1] = g * fit;
    data[k + 2] = b * fit;
  }
}

function erodeSoft(mask: Uint8Array, width: number, height: number): Float32Array {
  const eroded = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      if (mask[i] && mask[i - 1] && mask[i + 1] && mask[i - width] && mask[i + width]) eroded[i] = 1;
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
  options: { keepSkin?: boolean; keep?: KeepBase; tone?: Tone | null; body?: { x: number; y: number; v: number }[] | null; garment?: GarmentColour | null; below?: boolean; reveals?: boolean; between?: boolean } = {},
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
      let gains: Tone | null = null;
      let limbsKept: Uint8Array | null = null;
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
          if (alpha && options.below && options.garment && options.tone && options.body) {
            const limbs = limbMask(options.body, OW, OH, B, W, H);
            const changedNow = changedMask(before, after, W, H);
            const hemRow = !limbs ? null : options.between && options.garment.tol >= SKIN_GARMENT_TOL ? centreHemRow(changedNow, after, W, H, options.garment, options.body, OW, OH, B) : hemRowOf(changedNow, after, W, H, options.garment, limbs);
            if (limbs && hemRow !== null && bareLegsBelow(before, W, H, hemRow, limbs, options.tone)) photoBelow(alpha, W, H, hemRow);
          }
          if (alpha && options.keepSkin !== false) {
            const limbs = options.body ? limbMask(options.body, OW, OH, B, W, H) : null;
            const own = options.tone && limbs ? ownSkin(before, after, W, H, options.tone, limbs) : null;
            if (own && options.garment) dropGarment(own, after, W * H, options.garment);
            gains = own && options.tone && options.below && options.reveals ? toneGains(after, alpha, own, W, H, options.tone, limbs, options.garment ?? null) : null;
            limbsKept = limbs;
            skin = sameSkin(before, after, W, H, options.tone ?? null);
            if (options.garment) dropGarment(skin, after, W * H, options.garment);
            if (own) {
              const kept = erodeSoft(own, W, H);
              for (let i = 0; i < W * H; i += 1) skin[i] = Math.max(skin[i], kept[i]);
            }
          }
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
      if (gains) {
        const all = l.getImageData(0, 0, B.w, B.h);
        matchSkin(all.data, gains, B.w, B.h, limbsKept ? { mask: limbsKept, width: W, height: H } : undefined, options.garment ?? null);
        l.putImageData(all, 0, 0);
      }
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
