// The run with a primed top pass (prime.ts): the top pass gets the primed photo, the shopper sees their trousers back,
// and the hem lock and the trousers pass read the top on the primed pair. Passes and priming are stubbed here; what
// they do to pixels is prime.test.ts, keepTop.test.ts and the browser.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import catalog from '../../public/catalog.json';
import type { AccountView } from '@api/accountTypes';
import { forgetAdmitted } from '../account/gate';
import { useAccount } from '../account/store';
import { EMPTY_PROFILE } from '../body/profile';
import { parseCatalog } from '../catalog/types';
import { useLooks } from '../state/looks';
import { useApp } from '../state/store';
import type { PassGarment } from './pass';
import { addSideView, forgetPasses, makeTryOnLook, setBodyFinder } from './shoot';
import type { TryOnRunner } from './space';

const passes: { base: string; photo: string; category: string; keepFrom: PassGarment['keepFrom'] }[] = [];
const primedFor: (string | undefined)[] = [];

vi.mock('./pass', async (original) => ({
  ...(await original<typeof import('./pass')>()),
  dressPass: vi.fn(async (base: string, photo: string, _body: unknown, garment: PassGarment) => {
    passes.push({ base, photo, category: garment.category, keepFrom: garment.keepFrom });
    return { image: `${base}+${garment.category}`, box: null };
  }),
}));

vi.mock('./prime', () => ({
  primePhoto: vi.fn(async (photo: string, _body: unknown, hex: string | undefined) => {
    primedFor.push(hex);
    return { photo: `${photo}~primed`, restore: async (composite: string) => `${composite}~restored` };
  }),
}));

const PHOTO = { dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', width: 600, height: 900 };
const SIDE = { dataUrl: 'data:image/jpeg;base64,/9j/4AAQU0lERQ==', width: 600, height: 900 };
const FREE: AccountView = { billing: false, googleClientId: null, freeLooks: 5, pack: null, user: null };
const run: TryOnRunner = async () => new Blob(['unused'], { type: 'image/webp' });
const BODY = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, v: 1 }));

let version = 9000;
function ready(outfit: { top: boolean; bottom: boolean }, side = false) {
  version += 100;
  useApp.setState({
    catalog: parseCatalog(catalog),
    outfit: {
      top: outfit.top ? { itemId: 'E422992-000', colorCode: '09' } : null,
      bottom: outfit.bottom ? { itemId: 'E475598-000', colorCode: '32' } : null,
    },
    scene: 'studio',
    profile: { ...EMPTY_PROFILE },
    photos: { front: PHOTO, side: side ? SIDE : null, face: null },
    photoVersion: version,
  });
}

const front = () => {
  const key = useLooks.getState().latest!;
  return useLooks.getState().looks[key].views.front;
};

beforeEach(() => {
  passes.length = 0;
  primedFor.length = 0;
  forgetPasses();
  useLooks.setState({ looks: {}, busy: null, latest: null, remaining: null });
  useAccount.setState({ view: FREE, dialog: null, pending: false });
  forgetAdmitted();
  setBodyFinder(async () => BODY);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(new Blob([`photo ${url}`], { type: 'image/jpeg' }))));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a primed top pass', () => {
  it('runs on the primed photo, shows the trousers restored, and keeps the primed pair for the hem lock', async () => {
    ready({ top: true, bottom: false });
    await makeTryOnLook(run);
    const black = parseCatalog(catalog).find((i) => i.id === 'E422992-000')!.colors.find((c) => c.code === '09')!.hex;
    expect(primedFor).toEqual([black]);
    expect(passes).toEqual([{ base: `${PHOTO.dataUrl}~primed`, photo: `${PHOTO.dataUrl}~primed`, category: 'tops', keepFrom: undefined }]);
    expect(front()).toMatchObject({
      kind: 'done',
      image: `${PHOTO.dataUrl}~primed+tops~restored`,
      before: PHOTO.dataUrl,
      top: `${PHOTO.dataUrl}~primed+tops`,
      topBefore: `${PHOTO.dataUrl}~primed`,
    });
  });

  it('the trousers pass starts from the restored photo and finds the top on the primed pair, also when reused', async () => {
    ready({ top: true, bottom: true });
    await makeTryOnLook(run);
    const primedPair = { photo: `${PHOTO.dataUrl}~primed`, top: `${PHOTO.dataUrl}~primed+tops` };
    expect(passes[1]).toEqual({ base: `${PHOTO.dataUrl}~primed+tops~restored`, photo: PHOTO.dataUrl, category: 'bottoms', keepFrom: primedPair });
    expect(front()).toMatchObject({ image: `${PHOTO.dataUrl}~primed+tops~restored+bottoms`, top: primedPair.top, topBefore: primedPair.photo });

    passes.length = 0;
    useApp.getState().setColor('bottom', '09');
    await makeTryOnLook(run);
    expect(passes).toEqual([{ base: `${PHOTO.dataUrl}~primed+tops~restored`, photo: PHOTO.dataUrl, category: 'bottoms', keepFrom: primedPair }]);
    expect(front()).toMatchObject({ top: primedPair.top, topBefore: primedPair.photo });
  });

  it('never primes the trousers pass or the side photo', async () => {
    ready({ top: false, bottom: true });
    await makeTryOnLook(run);
    expect(primedFor).toEqual([]);
    ready({ top: true, bottom: true }, true);
    await makeTryOnLook(run);
    primedFor.length = 0;
    passes.length = 0;
    await addSideView(useLooks.getState().latest!, run);
    expect(primedFor).toEqual([]);
    expect(passes.map((p) => p.base)).toEqual([SIDE.dataUrl, `${SIDE.dataUrl}+tops`]);
  });
});
