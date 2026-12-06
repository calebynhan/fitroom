import { garmentOnlyUrl } from '@api/fit/garmentPhoto';
import { skinColouredHex } from './composite';
import { frameGarment } from './frame';
import type { GarmentPhotoType } from './space';

export { garmentOnlyUrl };

export interface GarmentPhoto {
  blob: Blob;
  type: GarmentPhotoType;
  url: string;
}

export function topCentreCoverage(pixels: Uint8ClampedArray, width: number, height: number): number {
  const at = (x: number, y: number, k: number) => pixels[(y * width + x) * 4 + k];
  const corners = [
    [1, 1],
    [width - 2, 1],
    [1, Math.floor(height * 0.1)],
    [width - 2, Math.floor(height * 0.1)],
  ];
  const backdrop = [0, 1, 2].map((k) => corners.reduce((s, [x, y]) => s + at(x, y, k), 0) / corners.length);
  let covered = 0;
  let total = 0;
  for (let y = 0; y < Math.floor(height * 0.15); y += 1) {
    for (let x = Math.floor(width * 0.3); x < Math.ceil(width * 0.7); x += 1) {
      total += 1;
      const d = Math.max(...[0, 1, 2].map((k) => Math.abs(at(x, y, k) - backdrop[k])));
      if (d > 30) covered += 1;
    }
  }
  return total ? covered / total : 0;
}

function lightSkin(r: number, g: number, b: number): boolean {
  return r > 95 && g > 40 && b > 20 && r > g && r > b && r - g > 15 && Math.max(r, g, b) - Math.min(r, g, b) > 15;
}

function deepSkin(r: number, g: number, b: number): boolean {
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;
  return luma >= DEEP_LUMA[0] && luma <= DEEP_LUMA[1] && r >= DEEP_RED * g && r - g >= DEEP_GAP && g >= b && r - b >= DEEP_WARMTH && r <= 2.6 * Math.max(1, b);
}

const DEEP_LUMA = [25, 105] as const;
const DEEP_WARMTH = 14;
const DEEP_RED = 1.3;
const DEEP_GAP = 16;

export function upperSkin(pixels: Uint8ClampedArray, width: number, height: number): number {
  const at = (x: number, y: number, k: number) => pixels[(y * width + x) * 4 + k];
  const backdrop = [0, 1, 2].map((k) => (at(1, 1, k) + at(width - 2, 1, k)) / 2);
  let skin = 0;
  let total = 0;
  for (let y = 0; y < Math.floor(height * 0.3); y += 1) {
    for (let x = Math.floor(width * 0.25); x < Math.ceil(width * 0.75); x += 1) {
      total += 1;
      const [r, g, b] = [at(x, y, 0), at(x, y, 1), at(x, y, 2)];
      const offBackdrop = Math.abs(r - backdrop[0]) + Math.abs(g - backdrop[1]) + Math.abs(b - backdrop[2]) > 40;
      if (offBackdrop && (lightSkin(r, g, b) || deepSkin(r, g, b))) skin += 1;
    }
  }
  return total ? skin / total : 0;
}

const MODEL_COVERAGE = 0.05;
const MODEL_SKIN = 0.01;
const ONLY_SKIN = 0.002;

export function isModelShot(pixels: Uint8ClampedArray, width: number, height: number): boolean {
  return topCentreCoverage(pixels, width, height) > MODEL_COVERAGE && upperSkin(pixels, width, height) > MODEL_SKIN;
}

export function isGarmentOnly(pixels: Uint8ClampedArray, width: number, height: number): boolean {
  return topCentreCoverage(pixels, width, height) <= MODEL_COVERAGE && upperSkin(pixels, width, height) <= ONLY_SKIN;
}

const PAINT_OFF_BACKDROP = 40;
const GARMENT_NEAR = 40;
const MIN_PAINTED = 0.002;
const PAINT_GROW = 0.006;
const UNPEOPLE_MAX = 1536;

function hexRgb(hex: string | undefined): [number, number, number] | null {
  const m = hex?.match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null;
}

function grow(mask: Float32Array, w: number, h: number, r: number, pick: (a: number, b: number) => number, mean: boolean): Float32Array {
  const pass = (src: Float32Array, horizontal: boolean) => {
    const out = new Float32Array(src.length);
    const [n, m] = horizontal ? [h, w] : [w, h];
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < m; j += 1) {
        let acc = 0;
        let count = 0;
        for (let d = Math.max(0, j - r); d <= Math.min(m - 1, j + r); d += 1) {
          const v = src[horizontal ? i * w + d : d * w + i];
          acc = count ? pick(acc, v) : v;
          count += 1;
        }
        out[horizontal ? i * w + j : j * w + i] = mean ? acc / count : acc;
      }
    }
    return out;
  };
  return pass(pass(mask, true), false);
}

const DARK_GARMENT = 70;
const DEEP_TONE = 0.6;
const UPPER = 0.55;
const REST_GARMENT = 0.85;
const REST_NEAR = 60;

export function unpeople(px: Uint8ClampedArray, w: number, h: number, hex?: string): number {
  const garment = hexRgb(hex);
  if (!garment || Math.max(...garment) > DARK_GARMENT) return 0;
  const backdrop = [0, 1, 2].map((k) => (px[(w + 1) * 4 + k] + px[(w + w - 2) * 4 + k]) / 2);
  const mask = new Float32Array(w * h);
  let count = 0;
  let deep = 0;
  let skin = 0;
  let rest = 0;
  const upper = Math.round(h * UPPER) * w;
  let restGarment = 0;
  for (let p = 0; p < w * h; p += 1) {
    const [r, g, b] = [px[p * 4], px[p * 4 + 1], px[p * 4 + 2]];
    if (Math.abs(r - backdrop[0]) + Math.abs(g - backdrop[1]) + Math.abs(b - backdrop[2]) <= PAINT_OFF_BACKDROP) continue;
    const off = Math.max(Math.abs(r - garment[0]), Math.abs(g - garment[1]), Math.abs(b - garment[2]));
    const isDeep = deepSkin(r, g, b);
    if ((lightSkin(r, g, b) || isDeep) && off > GARMENT_NEAR) {
      mask[p] = 1;
      count += 1;
      if (p < upper) {
        skin += 1;
        if (isDeep) deep += 1;
      }
      continue;
    }
    rest += 1;
    if (off <= REST_NEAR) restGarment += 1;
  }
  if (count / (w * h) < MIN_PAINTED || deep < DEEP_TONE * skin || restGarment < REST_GARMENT * rest) return 0;
  const r = Math.max(1, Math.round(w * PAINT_GROW));
  const alpha = grow(grow(mask, w, h, r, Math.max, false), w, h, r, (a, b) => a + b, true);
  for (let p = 0; p < w * h; p += 1) {
    const a = alpha[p];
    if (a <= 0) continue;
    for (let k = 0; k < 3; k += 1) px[p * 4 + k] = Math.round(px[p * 4 + k] * (1 - a) + backdrop[k] * a);
  }
  return count / (w * h);
}

export function canUnpeople(hex: string | undefined): boolean {
  const rgb = hexRgb(hex);
  return rgb !== null && !skinColouredHex(hex) && !lightSkin(...rgb) && !deepSkin(...rgb);
}

async function withoutPeople(blob: Blob, hex: string): Promise<Blob | null> {
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, UNPEOPLE_MAX / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (!unpeople(data.data, canvas.width, canvas.height, hex)) return null;
    ctx.putImageData(data, 0, 0);
    return await new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.95));
  } finally {
    bitmap.close();
  }
}

async function thumbnail(blob: Blob): Promise<Uint8ClampedArray | null> {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 60;
    canvas.height = 80;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, 60, 80);
    return ctx.getImageData(0, 0, 60, 80).data;
  } finally {
    bitmap.close();
  }
}

async function photoType(blob: Blob): Promise<GarmentPhotoType> {
  const px = await thumbnail(blob);
  return px && !isModelShot(px, 60, 80) ? 'flat-lay' : 'model';
}

const FETCH_MS = 15_000;

async function fetchImage(url: string): Promise<Blob | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_MS) });
  if (res.status === 404 || res.status === 403 || res.status === 410) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  if (!(res.headers.get('content-type') ?? '').startsWith('image/')) return null;
  return res.blob();
}

async function typeOf(blob: Blob): Promise<GarmentPhotoType> {
  try {
    return await photoType(blob);
  } catch {
    return 'model';
  }
}

async function garmentOnlyAlt(alts: string[]): Promise<{ blob: Blob; url: string } | null> {
  for (const alt of alts) {
    const blob = await fetchImage(alt).catch(() => null);
    const px = blob ? await thumbnail(blob).catch(() => null) : null;
    if (blob && px && isGarmentOnly(px, 60, 80) && !isModelShot(px, 60, 80)) return { blob, url: alt };
  }
  return null;
}

export async function loadGarmentPhoto(url: string, { frame = true, alts = [], hex, top = false }: { frame?: boolean; alts?: string[]; hex?: string; top?: boolean } = {}): Promise<GarmentPhoto | null> {
  const plain = garmentOnlyUrl(url);
  for (const candidate of plain ? [plain, url] : [url]) {
    const blob = await fetchImage(candidate);
    if (!blob) continue;
    const type = await typeOf(blob);
    const flat = type === 'model' ? await garmentOnlyAlt(alts) : null;
    if (flat) return { blob: frame ? await frameGarment(flat.blob) : flat.blob, type: 'flat-lay', url: flat.url };
    const bare = type === 'model' && top && hex && canUnpeople(hex) ? await withoutPeople(blob, hex).catch(() => null) : null;
    if (bare) return { blob: frame ? await frameGarment(bare) : bare, type: 'flat-lay', url: candidate };
    return { blob: frame ? await frameGarment(blob) : blob, type, url: candidate };
  }
  return null;
}
