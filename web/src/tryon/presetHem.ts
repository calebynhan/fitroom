import type { Body } from '../photos/body';
import { cmPerPx, lockHem, TUCK_SHARE } from './hemLock';
import { primePhoto, type Primed } from './prime';

export const PRESET_HEM = import.meta.env.VITE_PRESET_HEM !== '0';

export const NEUTRAL_SHARE = 0.12;
export const NEUTRAL_LEG_SHARE = 0.47;
export const MIN_SHARE = 0.02;
export const MAX_SHARE = 0.3;
const HAND_SHARE = 0.08;
const NOMINAL_STATURE_CM = 175;
const VISIBLE = 0.5;
const BAND_INSET = 0.15;
const REF_ROWS: [number, number] = [0.5, 0.75];
const TOP_TOL = 40;
const ON_TOP = 0.5;
const RUN_SHARE = 0.03;
const REACH_SHARE = 0.35;
const SIDE_SPAN = 1.05;
const HAND_POINTS = [15, 16, 17, 18, 19, 20, 21, 22];
const FINGER_CLEAR_CM = 2.5;
const MIN_BAND = 0.6;
const WARP_SHARE = 0.25;

export type PresetSkip = 'no landmarks' | 'no top' | 'tucked' | 'hands' | 'close' | 'too far';

export interface PresetPlan {
  from: number;
  to: number;
  x0: number;
  x1: number;
  top: number;
}

function torsoOf(body: Body, w: number, h: number) {
  if (body.length < 33 || [11, 12, 23, 24].some((i) => body[i].v < VISIBLE)) return null;
  const sh = { x: ((body[11].x + body[12].x) / 2) * w, y: ((body[11].y + body[12].y) / 2) * h };
  const hp = { x: ((body[23].x + body[24].x) / 2) * w, y: ((body[23].y + body[24].y) / 2) * h };
  const len = Math.hypot(hp.x - sh.x, hp.y - sh.y);
  return len > 10 ? { sh, hp, len } : null;
}

function neutralRow(body: Body, h: number, t: { sh: { y: number }; hp: { y: number }; len: number }): number {
  const ankles = [27, 28].filter((i) => body[i]?.v > VISIBLE).map((i) => body[i].y * h);
  if (ankles.length === 2) {
    const ankle = (ankles[0] + ankles[1]) / 2;
    if (ankle > t.hp.y + t.len) return t.sh.y + NEUTRAL_LEG_SHARE * (ankle - t.sh.y);
  }
  return t.hp.y + NEUTRAL_SHARE * t.len;
}

export function neutralHemRow(body: Body, w: number, h: number): number | null {
  const t = torsoOf(body, w, h);
  return t ? neutralRow(body, h, t) : null;
}

function readOwnHem(px: Uint8ClampedArray, w: number, h: number, t: { sh: { y: number }; hp: { x: number; y: number }; len: number }, body: Body): number | null {
  const xs = [body[23].x * w, body[24].x * w].sort((a, b) => a - b);
  const inset = BAND_INSET * (xs[1] - xs[0]);
  const xa = Math.max(0, Math.round(xs[0] + inset));
  const xb = Math.min(w - 1, Math.round(xs[1] - inset));
  if (xb - xa < 4) return null;
  const ref: number[][] = [[], [], []];
  for (let y = Math.round(t.sh.y + REF_ROWS[0] * t.len); y <= Math.round(t.sh.y + REF_ROWS[1] * t.len); y += 2)
    for (let x = xa; x <= xb; x += 2) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c += 1) ref[c].push(px[i + c]);
    }
  if (ref[0].length === 0) return null;
  const col = ref.map((v) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)]);
  const share = (y: number) => {
    let on = 0;
    for (let x = xa; x <= xb; x += 1) {
      const i = (y * w + x) * 4;
      if (Math.max(Math.abs(px[i] - col[0]), Math.abs(px[i + 1] - col[1]), Math.abs(px[i + 2] - col[2])) <= TOP_TOL) on += 1;
    }
    return on / (xb - xa + 1);
  };
  const y0 = Math.round(t.sh.y + REF_ROWS[1] * t.len);
  const y1 = Math.min(h - 1, Math.round(t.hp.y + REACH_SHARE * t.len));
  const run = Math.max(2, Math.round(RUN_SHARE * t.len));
  let off = 0;
  for (let y = y0; y <= y1; y += 1) {
    if (share(y) >= ON_TOP) off = 0;
    else if ((off += 1) >= run) return y - run;
  }
  return null;
}

export function ownHemRow(px: Uint8ClampedArray, w: number, h: number, body: Body): number | null {
  const t = torsoOf(body, w, h);
  return t ? readOwnHem(px, w, h, t, body) : null;
}

export function planPreset(px: Uint8ClampedArray, w: number, h: number, body: Body): PresetPlan | PresetSkip {
  const t = torsoOf(body, w, h);
  if (!t) return 'no landmarks';
  const from = readOwnHem(px, w, h, t, body);
  if (from === null) return 'no top';
  if (from < t.hp.y - TUCK_SHARE * t.len) return 'tucked';
  const xs = [body[11].x * w, body[12].x * w].sort((a, b) => a - b);
  for (const i of [15, 16]) {
    const x = body[i].x * w;
    const y = body[i].y * h;
    if (body[i].v > VISIBLE && x > xs[0] && x < xs[1] && y > t.sh.y + 0.4 * t.len && y < from + HAND_SHARE * t.len) return 'hands';
  }
  const to = Math.round(neutralRow(body, h, t));
  const move = Math.abs(to - from);
  if (move < MIN_SHARE * t.len) return 'close';
  if (move > MAX_SHARE * t.len) return 'too far';
  const span = SIDE_SPAN * Math.abs(body[23].x - body[24].x) * w;
  const x0 = Math.max(0, Math.round(t.hp.x - span));
  const x1 = Math.min(w - 1, Math.round(t.hp.x + span));
  const band = handBand(body, w, h);
  if (Math.min(x1, band.right) - Math.max(x0, band.left) < MIN_BAND * (x1 - x0)) return 'hands';
  return { from, to, x0, x1, top: Math.min(from, to) - WARP_SHARE * t.len };
}

export function handBand(body: Body, w: number, h: number): { left: number; right: number } {
  const limits = { left: -Infinity, right: Infinity };
  const t = torsoOf(body, w, h);
  const cmPx = cmPerPx(body, w, h, NOMINAL_STATURE_CM);
  if (!t || !cmPx) return limits;
  const cx = (t.sh.x + t.hp.x) / 2;
  const clear = FINGER_CLEAR_CM / cmPx;
  for (const i of HAND_POINTS) {
    if (!body[i] || body[i].v < VISIBLE || body[i].y * h < t.sh.y) continue;
    const x = body[i].x * w;
    if (x < cx) limits.left = Math.max(limits.left, x + clear);
    else limits.right = Math.min(limits.right, x - clear);
  }
  return limits;
}

export function presetPixels(px: Uint8ClampedArray, w: number, h: number, body: Body): { data: Uint8ClampedArray<ArrayBuffer>; plan: PresetPlan } | PresetSkip {
  const plan = planPreset(px, w, h, body);
  if (typeof plan === 'string') return plan;
  return { data: lockHem(px, w, h, plan.from, plan.to, plan.x0, plan.x1, plan.top, handBand(body, w, h)), plan };
}

async function pixelsOf(src: string): Promise<{ px: Uint8ClampedArray; w: number; h: number }> {
  const bitmap = await createImageBitmap(await (await fetch(src)).blob());
  try {
    const { width: w, height: h } = bitmap;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    ctx.drawImage(bitmap, 0, 0);
    return { px: ctx.getImageData(0, 0, w, h).data, w, h };
  } finally {
    bitmap.close();
  }
}

export async function presetHem(photo: string, body: Body | null): Promise<string | null> {
  if (!body) return null;
  try {
    const { px, w, h } = await pixelsOf(photo);
    const done = presetPixels(px, w, h, body);
    if (typeof done === 'string') return null;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.putImageData(new ImageData(done.data, w, h), 0, 0);
    return c.toDataURL('image/jpeg', 0.95);
  } catch (err: unknown) {
    console.warn('[preset] hem not set', err);
    return null;
  }
}

export async function prepareTop(photo: string, body: Body | null, topHex: string | undefined): Promise<Primed | null> {
  const set = PRESET_HEM ? await presetHem(photo, body) : null;
  const primed = await primePhoto(set ?? photo, body, topHex);
  if (primed) return primed;
  return set ? { photo: set, restore: async (made) => made } : null;
}
