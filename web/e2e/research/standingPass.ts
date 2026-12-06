import { productImage } from '@api/fit/catalogItem';
import { parseCatalog } from '../../src/catalog/types';
import { bodyOf } from '../../src/photos/body';
import { skinColouredHex } from '../../src/tryon/composite';
import { loadGarmentPhoto } from '../../src/tryon/garment';
import { blobToDataUrl, dressPass } from '../../src/tryon/pass';
import { garmentUrl, runSpace, type TryOnRunner } from '../../src/tryon/space';

export interface StandingPassInput {
  person: string;
  top: { name: string; colour: string };
}

export interface StandingPassResult {
  image: string;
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
