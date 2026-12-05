// Research only (docs/accuracy-research.md W1): the width lock (src/tryon/widthLock.ts) on one photo at several sizes,
// for research/accuracy/width/demo.mjs. Not part of the app.
import { estimate } from '@api/fit/profile';
import type { Body } from '../../src/photos/body';
import { cmPerPx } from '../../src/tryon/hemLock';
import { lockWidth, measureWidth, planWidth, type WidthGarment } from '../../src/tryon/widthLock';

async function pixels(src: string, w: number, h: number): Promise<Uint8ClampedArray> {
  const bmp = await createImageBitmap(await (await fetch(src)).blob());
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d')!;
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  return ctx.getImageData(0, 0, w, h).data;
}

async function jpeg(data: Uint8ClampedArray, w: number, h: number): Promise<string> {
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), w, h), 0, 0);
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
  return await new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.readAsDataURL(blob);
  });
}

export interface DemoInput {
  before: string;
  after: string;
  body: Body;
  heightCm: number;
  weightKg: number;
  sizes: { size: string; garment: WidthGarment }[];
  /** The size the photo shows (garment chest, cm). */
  anchorChestCm: number;
}

export async function widthDemo(input: DemoInput) {
  const bmp = await createImageBitmap(await (await fetch(input.after)).blob());
  const [W, H] = [bmp.width, bmp.height];
  bmp.close();
  const k = Math.min(1, 640 / W);
  const [w, h] = [Math.round(W * k), Math.round(H * k)];
  const [before, after, full] = await Promise.all([pixels(input.before, w, h), pixels(input.after, w, h), pixels(input.after, W, H)]);
  const est = estimate(input.heightCm, input.weightKg);
  const bodyCm = { chestCm: est.chestCm, waistCm: est.waistCm, hipsCm: est.hipsCm };
  const cmPx = cmPerPx(input.body, w, h, input.heightCm);
  const measure = measureWidth(before, after, w, h, input.body, cmPx ?? 1);
  const out = [];
  for (const s of input.sizes) {
    const plan = planWidth(measure, input.body, w, h, cmPx, bodyCm, s.garment, input.anchorChestCm);
    if ('skipped' in plan) {
      out.push({ size: s.size, skipped: plan.skipped });
      continue;
    }
    const locked = lockWidth(full, W, H, plan, k);
    out.push({ size: s.size, movedCm: plan.movedCm, rows: plan.rows.length, image: await jpeg(locked, W, H) });
  }
  return { W, H, cmPx, bodyCm, measured: measure?.rows.length ?? null, bottom: measure?.bottom ?? null, results: out };
}
