import { bodyOf } from '../../src/photos/body';
import { cmPerPx, garmentParts } from '../../src/tryon/hemLock';
import { armX, measureWidth } from '../../src/tryon/widthLock';
import { measureShoulders } from '../../src/tryon/shoulderLock';
import { isSkin } from '../../src/tryon/composite';

async function dataUrl(src: string): Promise<string> {
  const blob = await (await fetch(src)).blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('read'));
    reader.readAsDataURL(blob);
  });
}

async function pixels(src: string, w: number, h: number): Promise<Uint8ClampedArray> {
  const bmp = await createImageBitmap(await (await fetch(src)).blob());
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  return c.getContext('2d')!.getImageData(0, 0, w, h).data;
}

export async function widthWhy(input: { person: string; before: string; after: string; heightCm: number }) {
  const body = await bodyOf(await dataUrl(input.person));
  if (!body) return { summary: 'no landmarks' };
  const bmp = await createImageBitmap(await (await fetch(input.after)).blob());
  const k = Math.min(1, 640 / bmp.width);
  const [w, h] = [Math.round(bmp.width * k), Math.round(bmp.height * k)];
  bmp.close();
  const [before, after] = await Promise.all([pixels(input.before, w, h), pixels(input.after, w, h)]);
  const cmPx = cmPerPx(body, w, h, input.heightCm)!;
  const parts = garmentParts(before, after, w, h, body);
  const m = measureWidth(before, after, w, h, body, cmPx);
  const sh = { x: ((body[11].x + body[12].x) / 2) * w, y: ((body[11].y + body[12].y) / 2) * h };
  const hp = { x: ((body[23].x + body[24].x) / 2) * w, y: ((body[23].y + body[24].y) / 2) * h };
  const torso = hp.y - sh.y;
  const share = (y: number) => (y - sh.y) / torso;
  const bands = [
    [0.15, 0.45],
    [0.45, 0.75],
    [0.75, 1.1],
  ].map(([a, b]) => {
    const rows = (m?.rows ?? []).filter((r) => share(r.y) >= a && share(r.y) < b);
    const per = (dir: number) => rows.filter((r) => r.dir === dir).length;
    return `${a}-${b}: L ${per(-1)} R ${per(1)}`;
  });
  const lines: string[] = [];
  for (let y = Math.round(sh.y + 0.1 * torso); y < hp.y + 0.3 * torso && y < h; y += 6) {
    const row: string[] = [];
    for (let x = 0; x < w; x += 3) {
      const i = y * w + x;
      const gap = m?.rows.some((r) => r.y === y && (r.dir < 0 ? x <= r.edge && x >= r.gapEnd : x >= r.edge && x <= r.gapEnd));
      row.push(gap ? '-' : parts?.is(x, y) ? '#' : isSkin(after[i * 4], after[i * 4 + 1], after[i * 4 + 2]) ? 's' : parts?.changed[i] ? 'c' : '.');
    }
    const aL = armX(body, w, h, -1, y);
    const aR = armX(body, w, h, 1, y);
    const mark = (a: number | null) => (a === null ? '' : String(Math.round(a / 3)));
    lines.push(`${share(y).toFixed(2).padStart(5)} armL@${mark(aL).padStart(3)} armR@${mark(aR).padStart(3)} ${row.join('')}`);
  }
  const shoulders = parts ? measureShoulders(after, w, h, body, cmPx, parts.col) : null;
  const sh2 = (shoulders ?? []).map((s) => {
    const gaps = s.rows.map((r) => Math.round(s.side * (r.gapEnd - r.edge) * cmPx * 10) / 10);
    const need = 1.05 / cmPx;
    const okRows = s.rows.filter((r) => s.side * (r.gapEnd - r.edge) >= need);
    let best = 0;
    let cur = 0;
    let last = -9;
    for (const r of okRows) {
      cur = r.y - last === 1 ? cur + 1 : 1;
      last = r.y;
      best = Math.max(best, cur);
    }
    const bad = s.rows.filter((r) => s.side * (r.gapEnd - r.edge) < need).map((r) => r.y);
    return `${s.side < 0 ? 'L' : 'R'} ok ${okRows.length} run ${best} bad ${bad.join(',')} zone ${s.zone} framed ${s.framed} rows ${s.rows.length} end ${s.reachesEnd} gaps ${gaps.filter((_, i) => i % 4 === 0).join(',')}`;
  });
  const trace: string[] = [];
  for (const dir of [-1, 1] as const) {
    for (let y = Math.round(sh.y); y < sh.y + 0.5 * torso; y += 4) {
      const a = armX(body, w, h, dir, y);
      if (a === null) { trace.push(`${dir}@${share(y).toFixed(2)}:null`); continue; }
      const i = (y * w + Math.round(a)) * 4;
      trace.push(`${dir}@${share(y).toFixed(2)}:${after[i]},${after[i + 1]},${after[i + 2]}`);
    }
  }
  const col = parts ? parts.col.map((v) => Math.round(v)).join(',') : '-';
  return { trace, shoulders: sh2, summary: `col ${col}; shoulders ${sh2.join(' | ')}; rows ${m?.rows.length ?? 0}; ${bands.join('; ')}; cm/px ${cmPx.toFixed(3)}`, ascii: lines.join('\n') };
}
