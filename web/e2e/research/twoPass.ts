// Research only (docs/accuracy-research.md N12): the app's own front try-on, both passes, the way shoot.ts runs them
// (a primed top pass when prime.ts applies, then the trousers pass keeping the top), and the shipped top lock at every
// size, with the hem as read on the top-only photo and whether the finished photo still has it (sameHem). For
// research/accuracy/twopass.mjs. Not part of the app.
import { EMPTY_PROFILE, sizingBody } from '../../src/body/profile';
import { parseCatalog, productImage } from '../../src/catalog/types';
import { chartSizes, pickSize, TOP_TAPER_CM } from '../../src/fit/sizing';
import { bodyOf } from '../../src/photos/body';
import { changedMask, skinColouredHex } from '../../src/tryon/composite';
import { loadGarmentPhoto } from '../../src/tryon/garment';
import { cmPerPx, garmentParts, lockTopHem, measureHem, sameHem, type TopWidth } from '../../src/tryon/hemLock';
import { bodyInBox, topKeep } from '../../src/tryon/keepTop';
import { frameFor } from '../../src/tryon/pass';
import { dressPass } from '../../src/tryon/pass';
import { primePhoto } from '../../src/tryon/prime';
import { SHORT_SLEEVE_CM } from '../../src/tryon/sleeveLock';
import { garmentUrl, runSpace } from '../../src/tryon/space';

export interface TwoPassInput {
  person: string;
  top: { name: string; colour: string };
  bottom: { name: string; colour: string };
  heightCm: number;
  weightKg: number;
}

const dataUrlOf = async (src: string) => {
  const blob = await (await fetch(src)).blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('could not read'));
    reader.readAsDataURL(blob);
  });
};

const rgba = async (src: string) => {
  const b = await createImageBitmap(await (await fetch(src)).blob());
  const c = new OffscreenCanvas(b.width, b.height);
  const ctx = c.getContext('2d')!;
  ctx.drawImage(b, 0, 0);
  return { px: ctx.getImageData(0, 0, b.width, b.height).data, w: b.width, h: b.height };
};

export async function twoPass(input: TwoPassInput) {
  const items = parseCatalog(await (await fetch('/catalog.json')).json());
  const pick = (want: { name: string; colour: string }) => {
    const item = items.find((i) => i.name === want.name)!;
    const colour = item.colors.find((c) => c.name === want.colour)!;
    return { item, colour, url: garmentUrl(productImage(item, colour.code)!) };
  };
  const top = pick(input.top);
  const bottom = pick(input.bottom);
  const [tg, bg] = [await loadGarmentPhoto(top.url), await loadGarmentPhoto(bottom.url)];
  if (!tg || !bg) throw new Error('no garment photo');
  const photo = await dataUrlOf(input.person);
  const body = await bodyOf(photo);
  const started = Date.now();
  const primed = await primePhoto(photo, body, top.colour.hex);
  const made = (await dressPass(primed?.photo ?? photo, primed?.photo ?? photo, body, { blob: tg.blob, type: tg.type, category: 'tops', skinTone: skinColouredHex(top.colour.hex) }, runSpace, () => undefined)).image;
  const base = primed ? await primed.restore(made) : made;
  const topBefore = primed?.photo ?? photo;
  const keepFrom = primed ? { photo: primed.photo, top: made } : undefined;
  const final = (
    await dressPass(base, photo, body, { blob: bg.blob, type: bg.type, category: 'bottoms', skinTone: skinColouredHex(bottom.colour.hex), keepTop: true, ...(keepFrom ? { keepFrom } : {}) }, runSpace, () => undefined)
  ).image;
  const seconds = (Date.now() - started) / 1000;

  // the hem as read on the top-only photo, and whether the finished photo still has it
  const diag: Record<string, unknown> = { primed: Boolean(primed), landmarks: Boolean(body) };
  if (body) {
    const [b, t, f] = [await rgba(topBefore), await rgba(made), await rgba(final)];
    const hem = measureHem(b.px, t.px, b.w, b.h, body);
    const cm = cmPerPx(body, b.w, b.h, input.heightCm)!;
    diag.hem = hem && { row: hem.row, x0: Math.round(hem.x0), x1: Math.round(hem.x1) };
    diag.cmPx = cm;
    // as the trousers pass runs it: the bottoms crop at the model's size (pass.ts topKeeper)
    const box = await frameFor(base, photo, body, 'bottoms');
    if (box) {
      const cw = 576;
      const chh = Math.round((cw * box.h) / box.w);
      const crop = (src: { px: Uint8ClampedArray; w: number; h: number }) => {
        const c = new OffscreenCanvas(src.w, src.h);
        c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(src.px), src.w, src.h), 0, 0);
        const d = new OffscreenCanvas(cw, chh);
        const ctx = d.getContext('2d')!;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(c, box.x, box.y, box.w, box.h, 0, 0, cw, chh);
        return ctx.getImageData(0, 0, cw, chh).data;
      };
      const inBox = bodyInBox(body, box, b.w, b.h);
      const keep = topKeep(crop(b), crop(t), cw, chh, inBox);
      diag.keepCrop = keep ? Math.round(keep.reduce((a, v) => a + v, 0)) : null;
      if (keep) {
        // the kept area over the top-only crop, for a look (red = kept)
        const t2 = crop(t);
        for (let i = 0; i < keep.length; i += 1) if (keep[i] > 0) t2[i * 4] = Math.min(255, t2[i * 4] + 120);
        const c = new OffscreenCanvas(cw, chh);
        c.getContext('2d')!.putImageData(new ImageData(t2, cw, chh), 0, 0);
        const blob = await c.convertToBlob({ type: 'image/png' });
        diag.keepImage = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.readAsDataURL(blob);
        });
      }
      diag.hemCrop = measureHem(crop(b), crop(t), cw, chh, inBox);
    }
    if (hem) {
      diag.same = sameHem(b.px, t.px, f.px, b.w, b.h, body, hem, cm);
      // the share of the garment's pixels in the 3 cm over the hem that the trousers pass changed (sameHem: <= 10%)
      const parts = garmentParts(b.px, t.px, b.w, b.h, body)!;
      const changed = changedMask(t.px, f.px, b.w, b.h);
      const rows: string[] = [];
      let n = 0;
      let total = 0;
      for (let y = Math.round(hem.row - 3 / cm); y <= Math.round(hem.row - 0.4 / cm); y += 1) {
        let rn = 0;
        let rt = 0;
        for (let x = Math.ceil(hem.x0 + 1 / cm); x <= Math.floor(hem.x1 - 1 / cm); x += 1) {
          if (!parts.is(x, y)) continue;
          rt += 1;
          rn += changed[y * b.w + x];
        }
        n += rn;
        total += rt;
        rows.push(`${y}:${rn}/${rt}`);
      }
      diag.over = { n, total, rows: rows.join(' ') };
    }
  }

  const person = sizingBody({ ...EMPTY_PROFILE, heightCm: input.heightCm, weightKg: input.weightKg })!;
  const item = top.item;
  const chart = pickSize(item, person)?.chart ?? null;
  const locks: { size: string; lock: string; image?: string }[] = [];
  for (const size of body ? chartSizes(item) : []) {
    const spec = item.sizeChart?.[size];
    const lengthCm = spec?.garment?.lengthCm ?? spec?.lengthCm;
    if (!lengthCm || !body) continue;
    const sleeve = spec?.garment?.sleeveCm;
    const chestCm = spec?.garment?.chestCm;
    const anchorChestCm = chart ? item.sizeChart?.[chart]?.garment?.chestCm : undefined;
    const width: TopWidth | undefined =
      chestCm && anchorChestCm
        ? { body: { chestCm: person.chestCm, waistCm: person.waistCm, hipsCm: person.hipsCm }, garment: { chestCm, taperCm: TOP_TAPER_CM[item.fit] ?? TOP_TAPER_CM.regular }, anchorChestCm }
        : undefined;
    const locked = await lockTopHem(final, topBefore, body, input.heightCm, lengthCm, made, sleeve !== undefined && sleeve < SHORT_SLEEVE_CM ? sleeve : undefined, width);
    if ('skipped' in locked) {
      locks.push({ size, lock: `as drawn: ${locked.skipped}` });
      continue;
    }
    const parts = [
      locked.hem ? `hem ${locked.movedCm > 0 ? '+' : ''}${locked.movedCm} cm` : `hem as drawn (${locked.hemSkip})`,
      locked.sleeves ? 'sleeves' : 'sleeves as drawn',
      locked.widthCm !== null ? `sides ${locked.widthCm > 0 ? '+' : ''}${locked.widthCm} cm` : `sides as drawn (${locked.widthSkip ?? '?'})`,
    ];
    locks.push({ size, lock: parts.join(', '), image: locked.image });
  }
  return { top: made, topBefore, final, seconds, chart, diag, locks };
}
