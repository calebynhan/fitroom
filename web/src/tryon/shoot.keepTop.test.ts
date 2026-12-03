// Which passes are told to leave the top alone (pass.ts keepTop): only the trousers pass of a front photo that
// already wears the top. The pass itself is stubbed here; what it does with the flag is keepTop.test.ts and the browser.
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
import { addSideView, makeTryOnLook, setBodyFinder } from './shoot';
import type { TryOnRunner } from './space';

const passes: { base: string; category: string; keepTop: boolean | undefined }[] = [];

vi.mock('./pass', async (original) => ({
  ...(await original<typeof import('./pass')>()),
  dressPass: vi.fn(async (base: string, _photo: string, _body: unknown, garment: PassGarment) => {
    passes.push({ base, category: garment.category, keepTop: garment.keepTop });
    return { image: `${base}+${garment.category}`, box: null };
  }),
}));

const PHOTO = { dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', width: 600, height: 900 };
const SIDE = { dataUrl: 'data:image/jpeg;base64,/9j/4AAQU0lERQ==', width: 600, height: 900 };
const FREE: AccountView = { billing: false, googleClientId: null, freeLooks: 5, pack: null, user: null };
const run: TryOnRunner = async () => new Blob(['unused'], { type: 'image/webp' });

let version = 5000;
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

beforeEach(() => {
  passes.length = 0;
  useLooks.setState({ looks: {}, busy: null, latest: null, remaining: null });
  useAccount.setState({ view: FREE, dialog: null, pending: false });
  forgetAdmitted();
  setBodyFinder(async () => null);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(new Blob([`photo ${url}`], { type: 'image/jpeg' }))));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('which pass keeps the top', () => {
  it('the trousers pass of the front photo, once it wears the top; never the top pass', async () => {
    ready({ top: true, bottom: true });
    await makeTryOnLook(run);
    expect(passes.map((p) => [p.category, Boolean(p.keepTop)])).toEqual([
      ['tops', false],
      ['bottoms', true],
    ]);
    // and it starts from the photo wearing the top
    expect(passes[1].base).toBe(`${PHOTO.dataUrl}+tops`);
  });

  it('also when the top pass is reused and only the trousers are new', async () => {
    ready({ top: true, bottom: true });
    await makeTryOnLook(run);
    passes.length = 0;
    useApp.getState().setColor('bottom', '09');
    await makeTryOnLook(run);
    expect(passes.map((p) => [p.category, Boolean(p.keepTop)])).toEqual([['bottoms', true]]);
  });

  it('not for trousers alone, and not on the side photo', async () => {
    ready({ top: false, bottom: true });
    await makeTryOnLook(run);
    expect(passes.map((p) => [p.category, Boolean(p.keepTop)])).toEqual([['bottoms', false]]);
    passes.length = 0;
    ready({ top: true, bottom: true }, true);
    await makeTryOnLook(run);
    passes.length = 0;
    const key = useLooks.getState().latest;
    expect(key).toBeTruthy();
    await addSideView(key!, run);
    expect(passes.map((p) => [p.category, Boolean(p.keepTop)])).toEqual([
      ['tops', false],
      ['bottoms', false],
    ]);
  });
});
