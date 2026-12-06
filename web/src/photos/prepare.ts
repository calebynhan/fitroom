export type PhotoSlot = 'front' | 'side' | 'face';
export const PHOTO_SLOTS: PhotoSlot[] = ['front', 'side', 'face'];

export const PHOTO_GUIDE: Record<PhotoSlot, { label: string; hint: string; maxSide: number; maxChars: number }> = {
  front: { label: 'Front', hint: 'Full body, facing the camera, face clear', maxSide: 1536, maxChars: 900_000 },
  side: { label: 'Side', hint: 'Full body, left side to the camera', maxSide: 1024, maxChars: 900_000 },
  face: { label: 'Face', hint: 'Left profile, close up', maxSide: 768, maxChars: 450_000 },
};

export const MIN_SHARP_HEIGHT = 1000;
export const DARK_LUMA = 60;

export function photoWarning(slot: PhotoSlot, photo: Pick<PreparedPhoto, 'width' | 'height' | 'luma' | 'sourceHeight'>): string | null {
  if (slot === 'face') return null;
  if (photo.width > photo.height) {
    return "This is a landscape photo, so you're small in it. Use an upright one where you fill the frame from head to feet.";
  }
  const tall = photo.sourceHeight ?? photo.height;
  if (tall < MIN_SHARP_HEIGHT) {
    return `This photo is small (${tall} px tall), so your try-on will look soft. Use the original from your camera, not a screenshot or a sent copy.`;
  }
  if (photo.luma !== undefined && photo.luma < DARK_LUMA) return 'This photo is quite dark. In brighter light the try-on gets your shape and the colours right.';
  return null;
}

export interface PreparedPhoto {
  dataUrl: string;
  width: number;
  height: number;
  luma?: number;
  sourceHeight?: number;
}

export function meanLuma(px: Uint8ClampedArray): number {
  let s = 0;
  const n = px.length / 4;
  for (let i = 0; i < px.length; i += 4) s += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
  return n ? s / n : 0;
}

function measureLuma(source: CanvasImageSource): number | undefined {
  try {
    const c = document.createElement('canvas');
    c.width = 32;
    c.height = 32;
    const ctx = c.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(source, 0, 0, 32, 32);
    return meanLuma(ctx.getImageData(0, 0, 32, 32).data);
  } catch {
    return undefined;
  }
}

export class PhotoError extends Error {}

const MIN_SHORT_SIDE = 320;
const QUALITIES = [0.86, 0.74, 0.6];

export function fitWithin(w: number, h: number, maxSide: number): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

type Decoded = { source: CanvasImageSource; width: number; height: number; close: () => void };

async function decodeBlob(blob: Blob): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => undefined };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new PhotoError("Couldn't open that photo. Try a JPEG or PNG."));
    img.src = src;
  });
}

const SHRINK_STEPS = [1, 0.8, 0.64];

function encode(decoded: Decoded, maxSide: number, maxChars: number): PreparedPhoto {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new PhotoError('This browser cannot process photos.');
  for (const step of SHRINK_STEPS) {
    const { width, height } = fitWithin(decoded.width, decoded.height, Math.round(maxSide * step));
    canvas.width = width;
    canvas.height = height;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(decoded.source, 0, 0, width, height);
    for (const q of QUALITIES) {
      const dataUrl = canvas.toDataURL('image/jpeg', q);
      if (dataUrl.length <= maxChars) return { dataUrl, width, height, luma: measureLuma(canvas) };
    }
  }
  throw new PhotoError('That photo is too detailed to send. Try another one.');
}

export async function preparePhoto(file: File, slot: PhotoSlot): Promise<PreparedPhoto> {
  if (file.type && !file.type.startsWith('image/')) throw new PhotoError('That file is not a photo.');
  let decoded: Decoded;
  try {
    decoded = await decodeBlob(file);
  } catch (err: unknown) {
    throw err instanceof PhotoError ? err : new PhotoError("Couldn't open that photo. Try a JPEG or PNG.");
  }
  try {
    if (Math.min(decoded.width, decoded.height) < MIN_SHORT_SIDE) {
      throw new PhotoError(`That photo is too small. Use one at least ${MIN_SHORT_SIDE} px on its short side.`);
    }
    return { ...encode(decoded, PHOTO_GUIDE[slot].maxSide, PHOTO_GUIDE[slot].maxChars), sourceHeight: decoded.height };
  } finally {
    decoded.close();
  }
}

export async function downscaleDataUrl(dataUrl: string, maxSide: number, maxChars: number): Promise<string> {
  const img = await loadImage(dataUrl);
  return encode({ source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => undefined }, maxSide, maxChars).dataUrl;
}
