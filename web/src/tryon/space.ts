export interface SpaceRef {
  id: string;
  url: string;
  page: string;
}

export const FASHN_SPACE = 'fashn-ai/fashn-vton-1.5';

export function spaceRef(id: string): SpaceRef | null {
  const m = id.trim().match(/^(?:https:\/\/huggingface\.co\/spaces\/)?([\w.-]+)\/([\w.-]+?)\/?$/);
  if (!m) return null;
  const host = `${m[1]}-${m[2]}`.toLowerCase().replace(/[^a-z0-9-]/g, '-');
  return { id: `${m[1]}/${m[2]}`, url: `https://${host}.hf.space/`, page: `https://huggingface.co/spaces/${m[1]}/${m[2]}` };
}

export function spaceList(configured: string | undefined): SpaceRef[] {
  const own = configured ? spaceRef(configured) : null;
  const fashn = spaceRef(FASHN_SPACE)!;
  return own && own.id.toLowerCase() !== FASHN_SPACE ? [own, fashn] : [fashn];
}

export function ownServer(configured: string | undefined): SpaceRef | null {
  const text = configured?.trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const base = `${url.origin}${url.pathname.replace(/\/*$/, '/')}`;
    return { id: url.host, url: base, page: base };
  } catch {
    return null;
  }
}

export const OWN_SERVER = ownServer(import.meta.env.VITE_TRYON_URL);
export const METERED = OWN_SERVER === null;

export const SPACES = OWN_SERVER ? [OWN_SERVER] : spaceList(import.meta.env.VITE_TRYON_SPACE);
export const SPACE_URL = SPACES[0].url;
export const SPACE_PAGE = SPACES[0].page;

export const PASS_MS = 26_000;
const TIMESTEPS = 30;

export type TryOnCategory = 'tops' | 'bottoms' | 'one-pieces';

export type SpaceStatus = { kind: 'queued'; position: number | null; etaS: number | null } | { kind: 'running' };

export type GarmentPhotoType = 'flat-lay' | 'model';

export type TryOnRunner = (
  person: Blob,
  garment: Blob,
  category: TryOnCategory,
  photoType: GarmentPhotoType,
  onStatus: (s: SpaceStatus) => void,
  signal?: AbortSignal,
) => Promise<Blob>;

export class SpaceError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly quota = false,
    readonly detail: string | null = null,
    readonly cancelled = false,
  ) {
    super(message);
    this.name = 'SpaceError';
  }
}

export const cancelledError = (): SpaceError => new SpaceError('Cancelled.', true, false, null, true);

export const NO_PROGRESS_MS = OWN_SERVER ? 30 * 60_000 : 120_000;
export const PASS_LIMIT_MS = OWN_SERVER ? 60 * 60_000 : 10 * 60_000;
const CONNECT_EACH_MS = 20_000;
const CONNECT_MS = CONNECT_EACH_MS * SPACES.length + 5_000;
const DOWNLOAD_MS = 30_000;

export function within<T>(promise: Promise<T>, ms: number, signal: AbortSignal | undefined, onTimeout: () => Error): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) return reject(cancelledError());
    const timer = setTimeout(() => settle(() => reject(onTimeout())), Math.max(0, ms));
    const abort = () => settle(() => reject(cancelledError()));
    function settle(then: () => void) {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      then();
    }
    signal?.addEventListener('abort', abort, { once: true });
    promise.then(
      (v) => settle(() => resolve(v)),
      (e: unknown) => settle(() => reject(e)),
    );
  });
}

const tooSlow = (why: string) =>
  new SpaceError('The free try-on is taking too long (busy or stuck). Try again in a minute.', true, false, why);

export function describeSpaceError(raw: string | undefined): SpaceError {
  const text = (raw ?? '').trim();
  const detail = text ? text.slice(0, 300) : null;
  if (/zerogpu|gpu quota|runs limit|exceeded your|quota/i.test(text)) {
    return new SpaceError(
      "Hugging Face's free GPU time for your connection is used up for now. It resets within a day of your first try-on; try again then.",
      true,
      true,
      detail,
    );
  }
  if (/queue is full|too many|currently busy|gpu task aborted|no gpu was available|try again later/i.test(text)) {
    return new SpaceError('The free try-on is busy right now. Try again in a minute.', true, false, detail);
  }
  if (/sleep|building|starting|paused|metadata|could not (be )?(loaded|resolve)|connection|fetch|network|503|502/i.test(text)) {
    return new SpaceError('The free try-on model is waking up or unreachable. Try again in a minute.', true, false, detail);
  }
  if (/upload a person|person image/i.test(text)) return new SpaceError("The try-on couldn't read your photo. Try another one.", false, false, detail);
  return new SpaceError("The try-on didn't work for this photo. Try again, or use a clearer full-body photo.", true, false, detail);
}

export const IMAGE_PROXIES: [RegExp, string][] = [
  [/^https:\/\/image\.uniqlo\.com\//, '/uniqlo/'],
  [/^https:\/\/bananarepublic\.gap\.com\/webcontent\//, '/brand-img/br/'],
  [/^https:\/\/www\.gap\.com\/webcontent\//, '/brand-img/gap/'],
  [/^https:\/\/oldnavy\.gap\.com\/webcontent\//, '/brand-img/oldnavy/'],
  [/^https:\/\/athleta\.gap\.com\/webcontent\//, '/brand-img/athleta/'],
];

export function garmentUrl(url: string): string {
  for (const [from, to] of IMAGE_PROXIES) if (from.test(url)) return url.replace(from, to);
  return url;
}

type GradioClient = Awaited<ReturnType<typeof import('@gradio/client').Client.connect>>;
let client: Promise<GradioClient> | null = null;
export let connectedSpace: SpaceRef = SPACES[0];

function connect(): Promise<GradioClient> {
  if (!client) {
    client = import('@gradio/client')
      .then(async ({ Client }) => {
        let lastError: unknown = null;
        for (const space of SPACES) {
          try {
            const app = await within(Client.connect(space.url, { events: ['data', 'status'] }), CONNECT_EACH_MS, undefined, () => new Error(`${space.id}: connection timed out`));
            connectedSpace = space;
            return app;
          } catch (err: unknown) {
            console.warn(`[tryon] ${space.id} unreachable`, err);
            lastError = err;
          }
        }
        throw lastError;
      })
      .catch((err: unknown) => {
        client = null;
        throw err;
      });
  }
  return client;
}

export function warmUp(): Promise<void> {
  return connect().then(
    () => undefined,
    () => undefined,
  );
}

interface StatusMessage {
  type: 'status';
  stage?: string;
  message?: string | null;
  position?: number | null;
  eta?: number | null;
}

export const runSpace: TryOnRunner = async (person, garment, category, photoType, onStatus, signal) => {
  const started = Date.now();
  let app: GradioClient;
  try {
    app = await within(connect(), CONNECT_MS, signal, () => describeSpaceError('connection timed out'));
  } catch (err: unknown) {
    if (err instanceof SpaceError && (err.cancelled || !OWN_SERVER)) throw err;
    const why = err instanceof Error ? err.message : String(err);
    if (OWN_SERVER) throw new SpaceError(`Your try-on server at ${OWN_SERVER.url} isn't answering. Start it (tryon-server/README.md) and try again.`, true, false, why);
    throw describeSpaceError(why);
  }
  const job = app.submit('/try_on', {
    person_image: person,
    garment_image: garment,
    category,
    garment_photo_type: photoType,
    num_timesteps: TIMESTEPS,
    guidance_scale: 1.5,
    seed: 42,
    segmentation_free: true,
  });
  const messages = job[Symbol.asyncIterator]();
  let progressAt = Date.now();
  let lastStatus = '';
  try {
    for (;;) {
      const sinceProgress = Date.now() - progressAt;
      const sinceStart = Date.now() - started;
      const left = Math.min(NO_PROGRESS_MS - sinceProgress, PASS_LIMIT_MS - sinceStart);
      const next = await within(messages.next(), left, signal, () =>
        tooSlow(sinceStart + left >= PASS_LIMIT_MS ? `over ${PASS_LIMIT_MS / 60_000} minutes` : `no progress for ${NO_PROGRESS_MS / 1000} s`),
      );
      if (next.done) break;
      const msg = next.value;
      if (msg.type === 'status') {
        const status = msg as unknown as StatusMessage;
        if (status.stage === 'error') throw describeSpaceError(status.message ?? 'error');
        const now = `${status.stage}:${status.position ?? ''}`;
        if (now !== lastStatus) {
          lastStatus = now;
          progressAt = Date.now();
        }
        if (status.stage === 'pending') onStatus({ kind: 'queued', position: status.position ?? null, etaS: status.eta ?? null });
        else if (status.stage === 'generating') onStatus({ kind: 'running' });
      } else if (msg.type === 'data') {
        const out = (msg.data as { url?: string }[] | undefined)?.[0];
        if (!out?.url) throw describeSpaceError('no image in the result');
        const res = await within(fetch(out.url, { signal }), DOWNLOAD_MS, signal, () => tooSlow('result download timed out'));
        if (!res.ok) throw describeSpaceError(`result download failed: HTTP ${res.status}`);
        return await within(res.blob(), DOWNLOAD_MS, signal, () => tooSlow('result download timed out'));
      }
    }
  } catch (err: unknown) {
    void job.cancel?.().catch(() => undefined);
    if (err instanceof SpaceError) throw err;
    throw describeSpaceError(err instanceof Error ? err.message : String(err));
  }
  throw describeSpaceError('the try-on ended without a result');
};

export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

export function describeStatus(s: SpaceStatus): string {
  if (s.kind === 'running') return 'Dressing you…';
  if (s.position === null) return METERED ? 'Waiting for the free GPU…' : 'Waiting for your try-on server…';
  if (s.position <= 0) return 'Dressing you…';
  const eta = s.etaS && s.etaS > 0 ? ` · about ${Math.max(1, Math.round(s.etaS / 60))} min` : '';
  return `${ordinal(s.position + 1)} in line${eta}`;
}
