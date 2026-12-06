import { scoreTryOn, type TryOnScores } from '../../src/eval/metrics';
import { bodyOf } from '../../src/photos/body';
import type { Box } from '../../src/tryon/frame';
import { loadGarmentPhoto } from '../../src/tryon/garment';
import { blobToDataUrl, dressPass } from '../../src/tryon/pass';
import { OWN_SERVER, runSpace, type TryOnCategory, type TryOnRunner } from '../../src/tryon/space';

export interface TextureInput {
  person: string;
  garment: string;
  category: TryOnCategory;
  fabric: [number, number, number, number];
  gridWidth: number;
}

export interface TextureResult {
  image: string;
  raw: string;
  rawSize: [number, number];
  photoSize: [number, number];
  box: Box | null;
  garmentType: string;
  landmarks: boolean;
  seconds: number;
  scores: { full: TryOnScores; at576: TryOnScores; model: TryOnScores; modelGrid: [number, number] };
  stats: unknown;
}

interface Pixels {
  px: Uint8ClampedArray;
  width: number;
  height: number;
}

async function bitmapOf(src: string | Blob): Promise<ImageBitmap> {
  return createImageBitmap(typeof src === 'string' ? await (await fetch(src)).blob() : src);
}

async function pixels(src: string | Blob, width: number, height: number, region?: Box): Promise<Pixels> {
  const bmp = await bitmapOf(src);
  try {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    if (region) ctx.drawImage(bmp, region.x, region.y, region.w, region.h, 0, 0, width, height);
    else ctx.drawImage(bmp, 0, 0, width, height);
    return { px: ctx.getImageData(0, 0, width, height).data, width, height };
  } finally {
    bmp.close();
  }
}

async function serverStats(): Promise<unknown> {
  if (!OWN_SERVER) return null;
  try {
    const { Client } = await import('@gradio/client');
    const app = await Client.connect(OWN_SERVER.url);
    const out = await app.predict('/stats', {});
    return (out.data as unknown[])[0] ?? null;
  } catch (err: unknown) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export async function texturePass(input: TextureInput): Promise<TextureResult> {
  const photo = await blobToDataUrl(await (await fetch(input.person)).blob());
  const body = await bodyOf(photo);
  const garment = await loadGarmentPhoto(input.garment);
  const unframed = await loadGarmentPhoto(input.garment, { frame: false });
  if (!garment || !unframed) throw new Error(`no garment photo at ${input.garment}`);
  let raw: Blob | null = null;
  const run: TryOnRunner = async (...args) => {
    raw = await runSpace(...args);
    return raw;
  };
  const started = performance.now();
  const pass = await dressPass(photo, photo, body, { blob: garment.blob, type: garment.type, category: input.category }, run, () => undefined);
  const seconds = Math.round((performance.now() - started) / 100) / 10;
  if (!raw) throw new Error('the server returned nothing');
  const rawBlob: Blob = raw;
  const photoBmp = await bitmapOf(photo);
  const rawBmp = await bitmapOf(rawBlob);
  const photoSize: [number, number] = [photoBmp.width, photoBmp.height];
  const rawSize: [number, number] = [rawBmp.width, rawBmp.height];
  photoBmp.close();
  rawBmp.close();

  const garmentBmp = await bitmapOf(unframed.blob);
  const [gw, gh] = [300, Math.round((300 * garmentBmp.height) / garmentBmp.width)];
  garmentBmp.close();
  const product = { ...(await pixels(unframed.blob, gw, gh)), fabric: input.fabric };

  const score = async (w: number, h: number): Promise<TryOnScores> => {
    const before = await pixels(photo, w, h);
    const after = await pixels(pass.image, w, h);
    return scoreTryOn(before.px, after.px, w, h, product);
  };
  const full = await score(photoSize[0], photoSize[1]);
  const at576 = await score(576, Math.round((576 * photoSize[1]) / photoSize[0]));

  const box = pass.box ?? { x: 0, y: 0, w: photoSize[0], h: photoSize[1] };
  const grid: [number, number] = [input.gridWidth, Math.round((input.gridWidth * box.h) / box.w)];
  const crop = await pixels(photo, grid[0], grid[1], box);
  const drawn = await pixels(rawBlob, grid[0], grid[1]);
  const model = scoreTryOn(crop.px, drawn.px, grid[0], grid[1], product);

  return {
    image: pass.image,
    raw: await blobToDataUrl(rawBlob),
    rawSize,
    photoSize,
    box: pass.box,
    garmentType: garment.type,
    landmarks: Boolean(body),
    seconds,
    scores: { full, at576, model, modelGrid: grid },
    stats: await serverStats(),
  };
}
