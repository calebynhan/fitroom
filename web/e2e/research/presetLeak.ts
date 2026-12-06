import { productImage } from '@api/fit/catalogItem';
import { isOnePiece, parseCatalog } from '../../src/catalog/types';
import { bodyOf } from '../../src/photos/body';
import { skinColouredHex } from '../../src/tryon/composite';
import { loadGarmentPhoto } from '../../src/tryon/garment';
import { lockHem, measureHem } from '../../src/tryon/hemLock';
import { blobToDataUrl, dressPass } from '../../src/tryon/pass';
import { handBand, neutralHemRow, ownHemRow, prepareTop } from '../../src/tryon/presetHem';
import { garmentUrl, runSpace } from '../../src/tryon/space';

export interface PresetLeakInput {
  person: string;
  top: { id: string; colour: string };
  offsets: number[];
  preset: boolean;
}

export interface PresetLeakRow {
  offset: number;
  ownRow: number | null;
  sentRow: number | null;
  drawnRow: number | null;
  image: string;
  sent: string;
}

async function pixels(src: string): Promise<{ px: Uint8ClampedArray; w: number; h: number }> {
  const bmp = await createImageBitmap(await (await fetch(src)).blob());
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d')!;
  ctx.drawImage(bmp, 0, 0);
  return { px: ctx.getImageData(0, 0, bmp.width, bmp.height).data, w: bmp.width, h: bmp.height };
}

async function encode(px: Uint8ClampedArray<ArrayBuffer>, w: number, h: number): Promise<string> {
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d')!.putImageData(new ImageData(px, w, h), 0, 0);
  return blobToDataUrl(await c.convertToBlob({ type: 'image/png' }));
}

export async function presetLeak(input: PresetLeakInput): Promise<{ neutralRow: number | null; rows: PresetLeakRow[] }> {
  const items = parseCatalog(await (await fetch('/catalog.json')).json());
  const item = items.find((i) => i.id === input.top.id);
  if (!item) throw new Error(`${input.top.id} is not in the catalog`);
  const image = productImage(item, input.top.colour);
  if (!image) throw new Error(`${item.name} has no photo in colour ${input.top.colour}`);
  const hex = item.colors.find((c) => c.code === input.top.colour)?.hex;
  const garment = await loadGarmentPhoto(garmentUrl(image), { hex, top: item.slot === 'top' && !isOnePiece(item) });
  if (!garment) throw new Error(`${item.name}: no garment photo`);
  const person = await blobToDataUrl(await (await fetch(input.person)).blob());
  const body = await bodyOf(person);
  if (!body) throw new Error('no landmarks on the person');
  const { px, w, h } = await pixels(person);
  const own = ownHemRow(px, w, h, body);
  if (own === null) throw new Error("the person's own hem can't be read");
  const hips = ((body[23].y + body[24].y) / 2) * h;
  const len = hips - ((body[11].y + body[12].y) / 2) * h;
  const span = 1.05 * Math.abs(body[23].x - body[24].x) * w;
  const cx = ((body[23].x + body[24].x) / 2) * w;
  const pass = { blob: garment.blob, type: garment.type, category: 'tops' as const, skinTone: skinColouredHex(hex), hex, shape: item.shape };
  const rows: PresetLeakRow[] = [];
  for (const offset of input.offsets) {
    const made = Math.round(hips + offset * len);
    const variant = await encode(lockHem(px, w, h, own, made, Math.round(cx - span), Math.round(cx + span), Math.min(own, made) - 0.25 * len, handBand(body, w, h)), w, h);
    const vBody = (await bodyOf(variant)) ?? body;
    const set = input.preset ? await prepareTop(variant, vBody, hex) : null;
    const sent = set?.photo ?? variant;
    const sentPx = await pixels(sent);
    const { image: drawn } = await dressPass(sent, sent, vBody, pass, runSpace, () => undefined);
    const drawnPx = await pixels(drawn);
    rows.push({ offset, ownRow: ownHemRow((await pixels(variant)).px, w, h, vBody), sentRow: ownHemRow(sentPx.px, w, h, vBody), drawnRow: measureHem(sentPx.px, drawnPx.px, w, h, vBody)?.row ?? null, image: drawn, sent });
  }
  return { neutralRow: neutralHemRow(body, w, h), rows };
}
