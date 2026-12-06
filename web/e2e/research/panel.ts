import { EMPTY_PROFILE, sizingBody } from '../../src/body/profile';
import { parseCatalog } from '../../src/catalog/types';
import { chartSizes, pickSize, TOP_TAPER_CM } from '../../src/fit/sizing';
import { bodyOf } from '../../src/photos/body';
import { poseTips } from '../../src/photos/poseCheck';
import { lockTopHem, type TopWidth } from '../../src/tryon/hemLock';
import { applyShoulders, shoulderMoveCm } from './shoulderLock';
import { SHORT_SLEEVE_CM } from '../../src/tryon/sleeveLock';
import { standingPass } from './standingPass';

export interface PanelInput {
  person: string;
  top: { name: string; colour: string };
  heightCm: number;
  weightKg: number;
  result?: string;
  primeHex?: string;
  primedResult?: string;
  shoulders?: boolean;
}

export interface PanelLock {
  size: string;
  lock: string;
  hem: boolean;
  sleeves: boolean;
  sidesCm: number | null;
  shouldersCm?: number | null;
  image?: string;
}

export interface PanelResult {
  image: string;
  roomier: { pick: string; up: string; widthPickCm: number | null; widthUpCm: number | null; ratio: number | null } | null;
  primedPhoto?: string;
  primed?: string;
  seconds: number;
  landmarks: boolean;
  tips: string[];
  chart: string | null;
  locks: PanelLock[];
}

export async function panelCase(input: PanelInput): Promise<PanelResult> {
  const dataUrl = (src: string) =>
    fetch(src)
      .then((r) => r.blob())
      .then(
        (blob) =>
          new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(reader.error ?? new Error('could not read the try-on'));
            reader.readAsDataURL(blob);
          }),
      );
  const { primeMask, applyPrime, restorePrimed } = await import('../../src/tryon/prime');
  const rgba = async (src: string) => {
    const b = await createImageBitmap(await (await fetch(src)).blob());
    const c = new OffscreenCanvas(b.width, b.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(b, 0, 0);
    return { px: ctx.getImageData(0, 0, b.width, b.height).data, w: b.width, h: b.height };
  };
  const toUrl = async (px: Uint8ClampedArray, w: number, h: number) => {
    const c = new OffscreenCanvas(w, h);
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px), w, h), 0, 0);
    const blob = await c.convertToBlob({ type: 'image/png' });
    return new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(blob);
    });
  };
  const own = await rgba(input.person);
  const ownBody = await bodyOf(await dataUrl(input.person));
  const mask = input.primeHex ? primeMask(own.px, own.w, own.h, ownBody, input.primeHex) : null;
  let primedImage: string | undefined;
  let primedPhoto: string | undefined;
  let pass: { image: string; seconds: number };
  if (mask) {
    primedPhoto = await toUrl(applyPrime(own.px, mask), own.w, own.h);
    const made = input.primedResult ? { image: await dataUrl(input.primedResult), seconds: 0 } : await standingPass({ person: primedPhoto, top: input.top });
    primedImage = made.image;
    const p = await rgba(made.image);
    pass = { image: await toUrl(restorePrimed(own.px, p.px, mask), own.w, own.h), seconds: made.seconds };
  } else pass = input.result ? { image: await dataUrl(input.result), seconds: 0 } : await standingPass({ person: input.person, top: input.top });
  const photo = await new Promise<string>((resolve, reject) => {
    void fetch(input.person)
      .then((r) => r.blob())
      .then((blob) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error ?? new Error('could not read the photo'));
        reader.readAsDataURL(blob);
      }, reject);
  });
  const body = await bodyOf(photo);
  const item = parseCatalog(await (await fetch('/catalog.json')).json()).find((i) => i.name === input.top.name)!;
  const person = sizingBody({ ...EMPTY_PROFILE, heightCm: input.heightCm, weightKg: input.weightKg })!;
  const chart = pickSize(item, person)?.chart ?? null;
  const bmp = await createImageBitmap(await (await fetch(photo)).blob());
  const tips = poseTips(body, bmp.width, bmp.height, { heightCm: input.heightCm, chestCm: person.chestCm, waistCm: person.waistCm, hipsCm: person.hipsCm });
  bmp.close();
  const locks: PanelLock[] = [];
  for (const size of body ? chartSizes(item) : []) {
    const spec = item.sizeChart?.[size];
    const lengthCm = spec?.garment?.lengthCm ?? spec?.lengthCm;
    if (!lengthCm || !body) continue;
    const sleeve = spec?.garment?.sleeveCm;
    const chestCm = spec?.garment?.chestCm;
    const anchorChestCm = chart ? item.sizeChart?.[chart]?.garment?.chestCm : undefined;
    const shoulderCm = spec?.garment?.shoulderCm;
    const anchorShoulderCm = chart ? item.sizeChart?.[chart]?.garment?.shoulderCm : undefined;
    const width: TopWidth | undefined =
      chestCm && anchorChestCm
        ? { body: { chestCm: person.chestCm, waistCm: person.waistCm, hipsCm: person.hipsCm }, garment: { chestCm, taperCm: TOP_TAPER_CM[item.fit] ?? TOP_TAPER_CM.regular }, anchorChestCm }
        : undefined;
    const move = input.shoulders && shoulderCm && anchorShoulderCm ? shoulderMoveCm(shoulderCm, anchorShoulderCm) : null;
    const shoulders = async (image: string) => (move === null ? null : applyShoulders(image, primedPhoto ?? photo, primedImage ?? pass.image, body, input.heightCm, move));
    const locked = await lockTopHem(pass.image, primedPhoto ?? photo, body, input.heightCm, lengthCm, primedImage ?? pass.image, sleeve !== undefined && sleeve < SHORT_SLEEVE_CM ? sleeve : undefined, width);
    if ('skipped' in locked) {
      const sh = await shoulders(pass.image);
      const lock = `as drawn: ${locked.skipped}${locked.widthSkip ? `, sides ${locked.widthSkip}` : ''}`;
      if (sh && 'image' in sh) locks.push({ size, lock: `${lock}, shoulders ${sh.movedCm > 0 ? '+' : ''}${sh.movedCm} cm`, hem: false, sleeves: false, sidesCm: null, shouldersCm: sh.movedCm, image: sh.image });
      else locks.push({ size, lock: `${lock}${sh ? `, shoulders ${sh.skipped}` : ''}`, hem: false, sleeves: false, sidesCm: null });
      continue;
    }
    const sh = await shoulders(locked.image);
    const parts = [
      locked.hem ? `hem ${locked.movedCm > 0 ? '+' : ''}${locked.movedCm} cm` : `hem as drawn (${locked.hemSkip})`,
      locked.sleeves ? 'sleeves' : 'sleeves as drawn',
      locked.widthCm !== null ? `sides ${locked.widthCm > 0 ? '+' : ''}${locked.widthCm} cm` : `sides as drawn (${locked.widthSkip ?? '?'})`,
      ...(sh ? ['image' in sh ? `shoulders ${sh.movedCm > 0 ? '+' : ''}${sh.movedCm} cm` : `shoulders as drawn (${sh.skipped})`] : []),
    ];
    locks.push({ size, lock: parts.join(', '), hem: locked.hem, sleeves: locked.sleeves, sidesCm: locked.widthCm, shouldersCm: sh && 'image' in sh ? sh.movedCm : null, image: sh && 'image' in sh ? sh.image : locked.image });
  }
  const roomy = await roomierOf(locks, chart, item, photo, pass.image, body, input.heightCm);
  return { image: pass.image, roomier: roomy, primedPhoto, primed: primedImage, seconds: pass.seconds, landmarks: Boolean(body), tips, chart, locks };
}

async function roomierOf(
  locks: PanelLock[],
  chart: string | null,
  item: { sizes: string[]; sizeChart: Record<string, { garment?: { chestCm?: number } }> | null },
  photo: string,
  drawn: string,
  body: Awaited<ReturnType<typeof bodyOf>>,
  statureCm: number,
): Promise<PanelResult['roomier']> {
  if (!chart || !body) return null;
  const up = item.sizes[item.sizes.indexOf(chart) + 1];
  const chestPick = item.sizeChart?.[chart]?.garment?.chestCm;
  const chestUp = up ? item.sizeChart?.[up]?.garment?.chestCm : undefined;
  if (!up || !chestPick || !chestUp) return null;
  const { chestWidthCm, roomier } = await import('../../src/eval/roomier');
  const pixels = async (src: string) => {
    const b = await createImageBitmap(await (await fetch(src)).blob());
    const c = new OffscreenCanvas(b.width, b.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(b, 0, 0);
    return { px: ctx.getImageData(0, 0, b.width, b.height).data, w: b.width, h: b.height };
  };
  const before = await pixels(photo);
  const widthAt = async (size: string) => {
    const shown = await pixels(locks.find((l) => l.size === size)?.image ?? drawn);
    return chestWidthCm(before.px, shown.px, shown.w, shown.h, body, statureCm);
  };
  const [widthPickCm, widthUpCm] = [await widthAt(chart), await widthAt(up)];
  const ratio = widthPickCm !== null && widthUpCm !== null ? roomier(widthPickCm, widthUpCm, chestPick, chestUp).ratio : null;
  return { pick: chart, up, widthPickCm, widthUpCm, ratio };
}

export async function diagnose(input: { person: string; result: string; heightCm: number; sleeveCm: number }): Promise<Record<string, unknown>> {
  const { garmentParts, cmPerPx, measureHem } = await import('../../src/tryon/hemLock');
  const { armOf, measureSleeve, sleeveSkip, predictSleeveEnd, frontal } = await import('../../src/tryon/sleeveLock');
  const photo = await new Promise<string>((resolve) => {
    void fetch(input.person)
      .then((r) => r.blob())
      .then((blob) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsDataURL(blob);
      });
  });
  const body = await bodyOf(photo);
  if (!body) return { landmarks: false };
  const bmp = await createImageBitmap(await (await fetch(input.result)).blob());
  const k = Math.min(1, 640 / bmp.width);
  const [w, h] = [Math.round(bmp.width * k), Math.round(bmp.height * k)];
  const px = async (src: string) => {
    const b = await createImageBitmap(await (await fetch(src)).blob());
    const c = new OffscreenCanvas(w, h);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(b, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h).data;
  };
  const [before, after] = [await px(input.person), await px(input.result)];
  const parts = garmentParts(before, after, w, h, body);
  const cmPx = cmPerPx(body, w, h, input.heightCm);
  const out: Record<string, unknown> = { w, h, cmPx, colour: parts?.col ?? null, frontal: frontal(body, w, h), hem: measureHem(before, after, w, h, body) };
  if (!parts || !cmPx) return out;
  const sh = { x: ((body[11].x + body[12].x) / 2) * w, y: ((body[11].y + body[12].y) / 2) * h };
  const hp = { x: ((body[23].x + body[24].x) / 2) * w, y: ((body[23].y + body[24].y) / 2) * h };
  const hipW = Math.abs(body[23].x - body[24].x) * w;
  const cx = Math.round((sh.x + hp.x) / 2);
  const half = Math.max(4, Math.round(0.35 * hipW));
  const start = Math.round(sh.y + 0.5 * (hp.y - sh.y));
  const edges: number[] = [];
  let tried = 0;
  for (let x = cx - half; x <= cx + half; x += 2) {
    tried += 1;
    let y = start;
    while (y < start + 4 && !parts.is(x, y)) y += 1;
    if (!parts.is(x, y)) continue;
    let last = y;
    for (let yy = y + 1; yy < h && yy - last <= 3; yy += 1) if (parts.is(x, yy)) last = yy;
    edges.push(last);
  }
  edges.sort((a, b) => a - b);
  let changedAtStart = 0;
  for (let x = cx - half; x <= cx + half; x += 2) if (parts.changed[start * w + x]) changedAtStart += 1;
  Object.assign(out, { shoulderY: sh.y, hipY: hp.y, start, columns: tried, columnsWithGarment: edges.length, changedAtStart, medianEdge: edges[Math.floor(edges.length / 2)] ?? null, sampleAtStart: Array.from(after.subarray((start * w + cx) * 4, (start * w + cx) * 4 + 3)) });
  const to = predictSleeveEnd(input.heightCm, input.sleeveCm, cmPx);
  const centre = ((body[11].x + body[12].x + body[23].x + body[24].x) / 4) * w;
  out.sleeves = (['left', 'right'] as const).map((side) => {
    const arm = armOf(body, w, h, side);
    const m = arm ? measureSleeve(parts.is, w, h, arm, cmPx, centre, { px: after, changed: parts.changed }) : null;
    return { side, armLenCm: arm ? arm.len * cmPx : null, angle: arm ? (Math.atan2(Math.abs(arm.ux), arm.uy) * 180) / Math.PI : null, endCm: m ? m.end * cmPx : null, targetCm: to * cmPx, reachCm: arm ? arm.reach * cmPx : null, skip: sleeveSkip(body, w, h, side, m, to, cmPx) };
  });
  const { measureWidth } = await import('../../src/tryon/widthLock');
  const wm = measureWidth(before, after, w, h, body, cmPx, out.hem ? (out.hem as { row: number }).row : undefined);
  if (wm) {
    const sides = [-1, 1].map((dir) => {
      const rows = wm.rows.filter((r) => r.dir === dir);
      const gaps = rows.map((r) => Math.abs(r.gapEnd - r.edge) * cmPx).sort((a, b) => a - b);
      return { dir, rows: rows.length, heightCm: rows.length * cmPx, medianGapCm: gaps[Math.floor(gaps.length / 2)] ?? null };
    });
    out.width = { bottom: wm.bottom, sides };
  }
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d')!;
  const img = new ImageData(new Uint8ClampedArray(after), w, h);
  for (let y = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      if (parts.is(x, y)) img.data[i + 1] = Math.min(255, img.data[i + 1] + 110);
      else if (parts.changed[y * w + x]) img.data[i + 2] = Math.min(255, img.data[i + 2] + 140);
    }
  for (const side of ['left', 'right'] as const) {
    const arm = armOf(body, w, h, side);
    if (!arm) continue;
    for (let t = 0; t <= arm.len; t += 1) {
      const i = (Math.round(arm.sy + t * arm.uy) * w + Math.round(arm.sx + t * arm.ux)) * 4;
      img.data.set([255, 0, 0, 255], i);
    }
  }
  ctx.putImageData(img, 0, 0);
  const blob = await c.convertToBlob({ type: 'image/png' });
  out.overlay = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
  return out;
}
