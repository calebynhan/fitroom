// Research only (docs/accuracy-research.md W1, N6): one top pass on the real Space, made the way the app makes it
// (pose landmarks, garment photo, crop, runSpace, composite), for research/accuracy/width/standing_pass.mjs. Keeps the
// Space's raw output too, so the composite can be made again without spending GPU time. Not part of the app.
import { productImage } from '@api/fit/catalogItem';
import { parseCatalog } from '../../src/catalog/types';
import { bodyOf } from '../../src/photos/body';
import { skinColouredHex } from '../../src/tryon/composite';
import { loadGarmentPhoto } from '../../src/tryon/garment';
import { blobToDataUrl, dressPass } from '../../src/tryon/pass';
import { garmentUrl, runSpace, type TryOnRunner } from '../../src/tryon/space';

export interface StandingPassInput {
  /** URL of the shopper's photo. */
  person: string;
  /** Catalog name and colour name of the top, e.g. Crew Neck T-Shirt / Black. */
  top: { name: string; colour: string };
}

export interface StandingPassResult {
  /** The finished photo at the shopper's photo's resolution (data URL), as the app would show it before any lock. */
  image: string;
  /** What the Space returned for the crop it was shown (data URL). */
  raw: string;
  box: { x: number; y: number; w: number; h: number } | null;
  garmentType: string;
  garmentUrl: string;
  landmarks: boolean;
  seconds: number;
  statuses: string[];
}

async function dataUrlOf(src: string): Promise<string> {
  return blobToDataUrl(await (await fetch(src)).blob());
}

export async function standingPass(input: StandingPassInput): Promise<StandingPassResult> {
  const started = Date.now();
  const items = parseCatalog(await (await fetch('/catalog.json')).json());
  const item = items.find((i) => i.name === input.top.name);
  const colour = item?.colors.find((c) => c.name === input.top.colour);
  const image = item && colour ? productImage(item, colour.code) : undefined;
  if (!item || !colour || !image) throw new Error(`no ${input.top.colour} ${input.top.name} with a photo in catalog.json`);
  const garment = await loadGarmentPhoto(garmentUrl(image));
  if (!garment) throw new Error(`no garment photo for ${input.top.name}`);
  const photo = await dataUrlOf(input.person);
  const body = await bodyOf(photo);
  let raw: Blob | null = null;
  const run: TryOnRunner = async (...args) => {
    raw = await runSpace(...args);
    return raw;
  };
  const statuses: string[] = [];
  const pass = await dressPass(photo, photo, body, { blob: garment.blob, type: garment.type, category: 'tops', skinTone: skinColouredHex(colour.hex) }, run, (s) =>
    statuses.push(s.kind === 'queued' ? `queued ${s.position ?? '?'}` : 'running'),
  );
  if (!raw) throw new Error('the Space returned nothing');
  return {
    image: pass.image,
    raw: await blobToDataUrl(raw),
    box: pass.box,
    garmentType: garment.type,
    garmentUrl: garment.url,
    landmarks: Boolean(body),
    seconds: (Date.now() - started) / 1000,
    statuses: [...new Set(statuses)],
  };
}
