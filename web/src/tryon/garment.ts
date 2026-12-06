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
      if (offBackdrop && r > 95 && g > 40 && b > 20 && r > g && r > b && r - g > 15 && Math.max(r, g, b) - Math.min(r, g, b) > 15) skin += 1;
    }
  }
  return total ? skin / total : 0;
}

const MODEL_COVERAGE = 0.05;
const MODEL_SKIN = 0.01;

export function isModelShot(pixels: Uint8ClampedArray, width: number, height: number): boolean {
  return topCentreCoverage(pixels, width, height) > MODEL_COVERAGE && upperSkin(pixels, width, height) > MODEL_SKIN;
}

async function photoType(blob: Blob): Promise<GarmentPhotoType> {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 60;
    canvas.height = 80;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 'model';
    ctx.drawImage(bitmap, 0, 0, 60, 80);
    return isModelShot(ctx.getImageData(0, 0, 60, 80).data, 60, 80) ? 'model' : 'flat-lay';
  } finally {
    bitmap.close();
  }
}

const FETCH_MS = 15_000;

async function fetchImage(url: string): Promise<Blob | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_MS) });
  if (res.status === 404 || res.status === 403 || res.status === 410) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  if (!(res.headers.get('content-type') ?? '').startsWith('image/')) return null;
  return res.blob();
}

export async function loadGarmentPhoto(url: string, { frame = true }: { frame?: boolean } = {}): Promise<GarmentPhoto | null> {
  const plain = garmentOnlyUrl(url);
  for (const candidate of plain ? [plain, url] : [url]) {
    const blob = await fetchImage(candidate);
    if (!blob) continue;
    let type: GarmentPhotoType = 'model';
    try {
      type = await photoType(blob);
    } catch {
    }
    return { blob: frame ? await frameGarment(blob) : blob, type, url: candidate };
  }
  return null;
}
