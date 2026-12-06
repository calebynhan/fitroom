import { randomUUID } from 'node:crypto';
import { admit, asker, giveBack } from './_lib/account';
import type { AccountView } from './_lib/billing';
import { json, readJson } from './_lib/http';
import { extension, fetchProductImage, decodeDataUrl, type ImageInput } from './_lib/images';
import { comparedItems, parseLookRequest, type LookRequest } from './_lib/look';
import { claimAngle, issueLookToken, lookDigest, settleAngle, shotKey, verifyLookToken, type AngleOutcome } from './_lib/lookToken';
import { buildLookPrompt } from './_lib/photorealPrompt';
import { begin, check, currentUsage, end, lookCookie, looksLeft, recordImage } from './_lib/rateLimit';
import { describeNetworkError, describeTimeout, describeUpstreamError, type UpstreamFailure } from './_lib/upstreamError';

const OPENAI_EDITS_URL = 'https://api.openai.com/v1/images/edits';
const DEFAULT_MODEL = 'gpt-image-1.5';
const DEFAULT_QUALITY = 'medium';
const FUNCTION_BUDGET_MS = 112_000;
const MIN_UPSTREAM_MS = 15_000;
const LOG_BODY_CHARS = 1_000;

interface OpenAIImageResponse {
  data?: { b64_json?: string }[];
}

type Upstream = { b64: string } | (UpstreamFailure & { billable: boolean });

export function buildForm(images: ImageInput[], prompt: string, model: string, quality: string): FormData {
  const form = new FormData();
  form.append('model', model);
  images.forEach((img, i) => form.append('image[]', new Blob([img.bytes], { type: img.mime }), `ref${i + 1}.${extension(img.mime)}`));
  form.append('prompt', prompt);
  form.append('input_fidelity', 'high');
  form.append('size', '1024x1536');
  form.append('quality', quality);
  form.append('output_format', 'jpeg');
  form.append('output_compression', '88');
  return form;
}

async function readBody(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

async function callOpenAI(key: string, form: FormData, timeoutMs: number): Promise<Upstream> {
  try {
    const res = await fetch(OPENAI_EDITS_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await readBody(res);
    const b64 = (data as OpenAIImageResponse | null)?.data?.[0]?.b64_json;
    if (res.ok && b64) return { b64 };
    console.error('[api/photoreal] OpenAI error', res.status, JSON.stringify(data).slice(0, LOG_BODY_CHARS));
    return { ...describeUpstreamError(res.status, data), billable: false };
  } catch (err: unknown) {
    const name = err instanceof Error ? err.name : 'unknown';
    console.error('[api/photoreal] request failed', name);
    if (name === 'TimeoutError') return { ...describeTimeout(), billable: true };
    return { ...describeNetworkError(name), billable: false };
  }
}

async function gatherImages(req: LookRequest): Promise<{ images: ImageInput[]; products: ('top' | 'bottom')[] }> {
  const photos = [req.photos.front, req.photos.side, req.photos.face];
  const ordered = req.reference ? (req.compare ? [req.reference, ...photos] : [...photos, req.reference]) : photos;
  const own = ordered.map(decodeDataUrl);
  const fetched = await Promise.all(req.items.map(async (p) => ({ slot: p.slot, img: p.image ? await fetchProductImage(p.image) : null })));
  const products = fetched.filter((f): f is { slot: 'top' | 'bottom'; img: ImageInput } => f.img !== null);
  return {
    images: [...own.filter((i): i is ImageInput => i !== null), ...products.map((p) => p.img)],
    products: products.map((p) => p.slot),
  };
}

export async function POST(request: Request): Promise<Response> {
  const started = Date.now();
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    console.error('[api/photoreal] OPENAI_API_KEY is not set');
    return json({ error: 'Photos are not configured on this deployment.', retryable: false }, 503);
  }

  const usage = currentUsage(request, key);
  const who = asker(request);
  const billing = who.config.enabled;
  const parsed = parseLookRequest(await readJson(request));
  if (!parsed.ok) return json({ error: parsed.error, retryable: false, remaining: looksLeft(usage) }, 400);
  const req = parsed.value;
  const newLook = req.view === 'front' && !req.compare;
  const shot = shotKey(req.view, req.compare);

  let lookId: string | null = null;
  if (!newLook) {
    lookId = verifyLookToken(req.lookToken, key, lookDigest(req));
    if (!lookId) return json({ error: 'This look has expired or changed. Shoot it again.', retryable: false, remaining: looksLeft(usage) }, 403);
  }

  const verdict = check(usage, newLook, !billing);
  if (!verdict.ok) {
    const headers: Record<string, string> = verdict.retryAfterS ? { 'Retry-After': String(verdict.retryAfterS) } : {};
    return json({ error: verdict.error, retryable: verdict.retryable, remaining: looksLeft(usage) }, verdict.status, headers);
  }

  const chargedLook = newLook && billing ? `p:${randomUUID()}` : null;
  let account: AccountView | undefined;
  let charged = false;
  if (chargedLook) {
    const admission = await admit(who, chargedLook);
    if (!admission.ok) {
      const failure = { error: admission.error, code: admission.code, retryable: admission.code === 'unavailable', remaining: looksLeft(usage) };
      return json({ ...failure, ...(admission.view ? { account: admission.view } : {}) }, admission.status);
    }
    account = admission.view;
    charged = admission.charged;
  }
  if (lookId) {
    const angle = claimAngle(lookId, shot);
    if (!angle.ok) return json({ error: angle.error, retryable: angle.retryable, remaining: looksLeft(usage) }, angle.status);
  }

  let outcome: AngleOutcome = 'free';
  begin(usage.ip);
  try {
    const { images, products } = await gatherImages(req);
    const from = req.compare && req.items.find((p) => p.slot === req.compare?.slot)?.size;
    const compare = req.compare && from ? { slot: req.compare.slot, from, to: req.compare.size, delta: req.compare.delta } : undefined;
    const items = comparedItems(req.items, req.compare);
    const prompt = buildLookPrompt({ ...req, items, roles: { reference: Boolean(req.reference), products, compare } });
    const model = process.env.OPENAI_IMAGE_MODEL || DEFAULT_MODEL;
    const quality = process.env.OPENAI_IMAGE_QUALITY || DEFAULT_QUALITY;
    const timeoutMs = Math.max(MIN_UPSTREAM_MS, FUNCTION_BUDGET_MS - (Date.now() - started));
    const result = await callOpenAI(key, buildForm(images, prompt, model, quality), timeoutMs);

    if ('error' in result) {
      const { billable, status, ...failure } = result;
      if (billable) {
        recordImage(usage.ip);
        outcome = 'billed';
      }
      if (charged && chargedLook) account = (await giveBack(who, chargedLook)) ?? account;
      charged = false;
      return json({ ...failure, remaining: looksLeft(usage), ...(account ? { account } : {}) }, status);
    }

    recordImage(usage.ip);
    outcome = 'done';
    const image = `data:image/jpeg;base64,${result.b64}`;
    if (req.compare) {
      const echo = { slot: req.compare.slot, size: req.compare.size };
      return json({ image, view: req.view, compare: echo, remaining: looksLeft(usage) });
    }
    if (lookId) return json({ image, view: req.view, remaining: looksLeft(usage) });
    const lookToken = issueLookToken(key, lookDigest(req));
    if (billing) return json({ image, view: req.view, lookToken, remaining: looksLeft(usage), ...(account ? { account } : {}) });
    return json({ image, view: req.view, lookToken, remaining: looksLeft({ ...usage, looks: usage.looks + 1 }) }, 200, {
      'Set-Cookie': lookCookie(usage, key),
    });
  } finally {
    if (lookId) settleAngle(lookId, shot, outcome);
    if (charged && outcome !== 'done' && chargedLook) await giveBack(who, chargedLook);
    end(usage.ip);
  }
}
