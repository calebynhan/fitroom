// Research only (W1): the visible-side rows measureWidth finds on one photo, for checking them by eye.
import type { Body } from '../../src/photos/body';
import { cmPerPx } from '../../src/tryon/hemLock';
import { measureWidth } from '../../src/tryon/widthLock';

async function pixels(src: string, w: number, h: number): Promise<Uint8ClampedArray> {
  const bmp = await createImageBitmap(await (await fetch(src)).blob());
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  return c.getContext('2d')!.getImageData(0, 0, w, h).data;
}

export async function widthRows(input: { before: string; after: string; body: Body; heightCm: number }) {
  const bmp = await createImageBitmap(await (await fetch(input.after)).blob());
  const k = Math.min(1, 640 / bmp.width);
  const [w, h] = [Math.round(bmp.width * k), Math.round(bmp.height * k)];
  bmp.close();
  const [before, after] = await Promise.all([pixels(input.before, w, h), pixels(input.after, w, h)]);
  const cmPx = cmPerPx(input.body, w, h, input.heightCm) ?? 1;
  return { w, h, rows: measureWidth(before, after, w, h, input.body, cmPx)?.rows ?? [] };
}
