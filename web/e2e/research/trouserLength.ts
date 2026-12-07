import { bodyOf } from '../../src/photos/body';
import { changedMask } from '../../src/tryon/composite';
import { legsOf, legX } from '../../src/tryon/hemlineLock';

async function dataUrl(src: string): Promise<string> {
  const blob = await (await fetch(src)).blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('read'));
    reader.readAsDataURL(blob);
  });
}

async function pixels(src: string, size?: { w: number; h: number }): Promise<{ px: Uint8ClampedArray; w: number; h: number }> {
  const bmp = await createImageBitmap(await (await fetch(src)).blob());
  const [w, h] = size ? [size.w, size.h] : [bmp.width, bmp.height];
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
  const out = { px: c.getContext('2d')!.getImageData(0, 0, w, h).data, w, h };
  bmp.close();
  return out;
}

export async function trouserLength(input: { person: string; after: string; heightCm: number; hex: string }) {
  const body = await bodyOf(await dataUrl(input.person));
  if (!body) return { error: 'no landmarks' };
  const after = await pixels(input.after);
  const before = await pixels(input.person, after);
  const { w, h } = after;
  const legs = legsOf(body, w, h, input.heightCm);
  if (typeof legs === 'string') return { error: legs };
  const changed = changedMask(before.px, after.px, w, h);
  const thigh = legs.knee.y - legs.hip.y;
  const samples: number[][] = [];
  for (let y = Math.round(legs.hip.y + 0.3 * thigh); y < Math.round(legs.knee.y); y += 2) {
    for (const line of legs.lines) {
      const cx = Math.round(legX(line, y));
      for (let x = cx - 4; x <= cx + 4; x += 1) {
        const k = (y * w + x) * 4;
        if (changed[y * w + x]) samples.push([after.px[k], after.px[k + 1], after.px[k + 2]]);
      }
    }
  }
  const med = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
  const col = [0, 1, 2].map((c) => med(samples.map((s) => s[c])));
  const near = (k: number) => Math.max(Math.abs(after.px[k] - col[0]), Math.abs(after.px[k + 1] - col[1]), Math.abs(after.px[k + 2] - col[2])) <= 40;
  const feet = [29, 30, 31, 32].filter((i) => body[i].v > 0.3).map((i) => body[i].y * h);
  const floorRow = feet.length ? Math.max(...feet) : legs.ankle.y + (0.045 * input.heightCm) / legs.cmPx;
  const half = Math.max(2, Math.round(0.12 * legs.hipWidth));
  const hems = legs.lines.map((line, n) => {
    const foot = [n === 0 ? 31 : 32].map((i) => ({ x: body[i].x * w, y: body[i].y * h }))[0];
    const ext = [...line, foot];
    let last = Math.round(legs.knee.y);
    for (let y = last; y < Math.min(h, floorRow + 2); y += 1) {
      const cx = Math.round(legX(ext, y));
      let n2 = 0;
      let t = 0;
      for (let x = Math.max(0, cx - half); x <= Math.min(w - 1, cx + half); x += 1) {
        t += 1;
        if (near((y * w + x) * 4)) n2 += 1;
      }
      if (n2 / t >= 0.4) last = y;
      else if (y - last > 3 / legs.cmPx) break;
    }
    return last;
  });
  return {
    size: [w, h],
    col,
    cmPx: legs.cmPx,
    ankleRow: legs.ankle.y,
    floorRow,
    hems,
    heightsCm: hems.map((r) => (floorRow - r) * legs.cmPx),
    ankleCm: (floorRow - legs.ankle.y) * legs.cmPx,
  };
}
