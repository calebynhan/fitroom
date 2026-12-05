// Research only: why measureWidth finds no sides on a photo (counts per reason).
import type { Body } from '../../src/photos/body';
import { cmPerPx, garmentParts } from '../../src/tryon/hemLock';
import { armX } from '../../src/tryon/widthLock';
import { isSkin } from '../../src/tryon/composite';

async function pixels(src: string, w: number, h: number) {
  const bmp = await createImageBitmap(await (await fetch(src)).blob());
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
  return c.getContext('2d')!.getImageData(0, 0, w, h).data;
}

export async function widthDebug(beforeUrl: string, afterUrl: string, body: Body, heightCm: number) {
  const bmp = await createImageBitmap(await (await fetch(afterUrl)).blob());
  const k = Math.min(1, 640 / bmp.width);
  const [w, h] = [Math.round(bmp.width * k), Math.round(bmp.height * k)];
  const [before, after] = [await pixels(beforeUrl, w, h), await pixels(afterUrl, w, h)];
  const parts = garmentParts(before, after, w, h, body)!;
  const cmPx = cmPerPx(body, w, h, heightCm)!;
  const sh = { x: ((body[11].x + body[12].x) / 2) * w, y: ((body[11].y + body[12].y) / 2) * h };
  const hp = { x: ((body[23].x + body[24].x) / 2) * w, y: ((body[23].y + body[24].y) / 2) * h };
  const lines: string[] = [`w ${w} h ${h} col ${parts.col} sh ${sh.x.toFixed(0)},${sh.y.toFixed(0)} hp ${hp.x.toFixed(0)},${hp.y.toFixed(0)} cmPx ${cmPx.toFixed(3)}`];
  for (let y = Math.round(sh.y + 0.2 * (hp.y - sh.y)); y < hp.y + 20; y += 8) {
    const f = (y - sh.y) / (hp.y - sh.y);
    const cx = Math.round(sh.x + f * (hp.x - sh.x));
    const row = [];
    for (let x = 0; x < w; x += 4) {
      const i = y * w + x;
      row.push(parts.is(x, y) ? '#' : isSkin(after[i * 4], after[i * 4 + 1], after[i * 4 + 2]) ? 's' : parts.changed[i] ? 'c' : '.');
    }
    const aL = armX(body, w, h, -1, y);
    const aR = armX(body, w, h, 1, y);
    lines.push(`${String(y).padStart(4)} cx ${cx} armL ${aL?.toFixed(0) ?? '-'} armR ${aR?.toFixed(0) ?? '-'} ${row.join('')}`);
  }
  return lines.join('\n');
}
