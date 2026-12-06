import type { Body } from '../photos/body';
import { cmPerPx, lockHem } from '../tryon/hemLock';
import { handBand, neutralHemRow, ownHemRow, planPreset, presetPixels } from '../tryon/presetHem';

export const SETTLED_CM = 1.5;
export const PRESET_OFFSETS = [-0.02, 0.06, 0.16, 0.27];

export interface PresetEval {
  lengths: number;
  read: number;
  set: number;
  settled: number;
  readErrorCm: number | null;
  spreadCm: number | null;
  offCm: number | null;
}

export function presetEval(px: Uint8ClampedArray, w: number, h: number, body: Body, statureCm: number): PresetEval | null {
  const cmPx = cmPerPx(body, w, h, statureCm);
  const own = ownHemRow(px, w, h, body);
  const neutral = neutralHemRow(body, w, h);
  if (cmPx === null || own === null || neutral === null) return null;
  const hips = ((body[23].y + body[24].y) / 2) * h;
  const len = hips - ((body[11].y + body[12].y) / 2) * h;
  const span = 1.05 * Math.abs(body[23].x - body[24].x) * w;
  const x0 = Math.round(((body[23].x + body[24].x) / 2) * w - span);
  const x1 = Math.round(((body[23].x + body[24].x) / 2) * w + span);
  const errors: number[] = [];
  const after: number[] = [];
  let set = 0;
  for (const share of PRESET_OFFSETS) {
    const made = Math.round(hips + share * len);
    const variant = lockHem(px, w, h, own, made, x0, x1, Math.min(own, made) - 0.25 * len, handBand(body, w, h));
    const read = ownHemRow(variant, w, h, body);
    if (read !== null) errors.push(Math.abs(read - made) * cmPx);
    const plan = planPreset(variant, w, h, body);
    const out = presetPixels(variant, w, h, body);
    if (typeof out !== 'string') set += 1;
    const row = typeof plan === 'string' && plan !== 'close' ? null : ownHemRow(typeof out === 'string' ? variant : out.data, w, h, body);
    if (row !== null) after.push(row);
  }
  return {
    lengths: PRESET_OFFSETS.length,
    read: errors.length,
    set,
    settled: after.filter((r) => Math.abs(r - neutral) * cmPx <= SETTLED_CM).length,
    readErrorCm: errors.length > 0 ? Math.round(Math.max(...errors) * 100) / 100 : null,
    spreadCm: after.length === PRESET_OFFSETS.length ? Math.round((Math.max(...after) - Math.min(...after)) * cmPx * 100) / 100 : null,
    offCm: after.length > 0 ? Math.round(Math.max(...after.map((r) => Math.abs(r - neutral))) * cmPx * 100) / 100 : null,
  };
}
