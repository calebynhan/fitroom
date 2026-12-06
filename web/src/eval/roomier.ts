import type { Body } from '../photos/body';
import { cmPerPx, garmentOf } from '../tryon/hemLock';

export const CHEST_BAND = [0.15, 0.45] as const;
const GAP_PX = 3;
const MIN_ROWS = 0.5;
const VISIBLE = 0.5;

export function runThrough(isGarment: (x: number, y: number) => boolean, w: number, y: number, cx: number): number {
  const c = Math.round(cx);
  if (c < 0 || c >= w || !isGarment(c, y)) return 0;
  const walk = (step: 1 | -1) => {
    let last = c;
    for (let x = c + step; x >= 0 && x < w && Math.abs(x - last) <= GAP_PX + 1; x += step) if (isGarment(x, y)) last = x;
    return last;
  };
  return walk(1) - walk(-1) + 1;
}

export function chestWidthPx(isGarment: (x: number, y: number) => boolean, w: number, h: number, body: Body): number | null {
  if (body.length < 33 || [11, 12, 23, 24].some((i) => body[i].v < VISIBLE)) return null;
  const sh = { x: ((body[11].x + body[12].x) / 2) * w, y: ((body[11].y + body[12].y) / 2) * h };
  const hp = { x: ((body[23].x + body[24].x) / 2) * w, y: ((body[23].y + body[24].y) / 2) * h };
  const widths: number[] = [];
  const [y0, y1] = CHEST_BAND.map((f) => Math.round(sh.y + f * (hp.y - sh.y)));
  for (let y = Math.max(0, y0); y <= Math.min(h - 1, y1); y += 1) {
    const f = hp.y === sh.y ? 0 : (y - sh.y) / (hp.y - sh.y);
    const width = runThrough(isGarment, w, y, sh.x + f * (hp.x - sh.x));
    if (width > 0) widths.push(width);
  }
  if (widths.length < MIN_ROWS * (y1 - y0 + 1)) return null;
  const sorted = [...widths].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export function chestWidthCm(before: Uint8ClampedArray, after: Uint8ClampedArray, w: number, h: number, body: Body, statureCm: number): number | null {
  const isGarment = garmentOf(before, after, w, h, body);
  const cmPx = cmPerPx(body, w, h, statureCm);
  const px = isGarment && cmPx ? chestWidthPx(isGarment, w, h, body) : null;
  return px !== null && cmPx ? px * cmPx : null;
}

export function expectedWidthGainCm(roundCm: number): number {
  return roundCm / Math.PI;
}

export interface Roomier {
  gainCm: number;
  expectedCm: number;
  ratio: number;
}

export function roomier(widthPickCm: number, widthUpCm: number, chestPickCm: number, chestUpCm: number): Roomier {
  const expectedCm = expectedWidthGainCm(chestUpCm - chestPickCm);
  const gainCm = widthUpCm - widthPickCm;
  return { gainCm, expectedCm, ratio: expectedCm > 0 ? gainCm / expectedCm : 0 };
}
