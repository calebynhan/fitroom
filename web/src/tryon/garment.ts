import { garmentOnlyUrl } from '@api/fit/garmentPhoto';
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

export async function loadGarmentPhoto(url: string, { frame = true, alts = [] }: { frame?: boolean; alts?: string[] } = {}): Promise<GarmentPhoto | null> {
  const plain = garmentOnlyUrl(url);
  for (const candidate of plain ? [plain, url] : [url]) {
    const blob = await fetchImage(candidate);
    if (!blob) continue;
    const type = await typeOf(blob);
    const flat = type === 'model' ? await garmentOnlyAlt(alts) : null;
    if (flat) return { blob: frame ? await frameGarment(flat.blob) : flat.blob, type: 'flat-lay', url: flat.url };
    return { blob: frame ? await frameGarment(blob) : blob, type, url: candidate };
  }
  return null;
}
