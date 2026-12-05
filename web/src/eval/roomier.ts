// "A size up must look roomier in the shots" (CLAUDE.md, product principles) as a number for `npm run eval`: how much
// wider the top is drawn at a size up than at the size picked, against how much wider its size chart says it is. The
// photo shows the garment as photographed, and only its hem and short sleeves follow the size (hem lock), so today
// this is about 0: a capability the eval records, not one it requires.
import type { Body } from '../photos/body';
import { cmPerPx, garmentOf } from '../tryon/hemLock';

/** The chest: from 15% to 45% of the way from the shoulders' midpoint to the hips'. */
export const CHEST_BAND = [0.15, 0.45] as const;
/** Gaps in a row of garment pixels bridged while walking out from the body's centre (a crease, a seam's shadow). */
const GAP_PX = 3;
/** Rows of the band that must have a garment run for the width to count. */
const MIN_ROWS = 0.5;
/** Landmarks below this visibility don't place the chest (hemLock.ts uses the same). */
const VISIBLE = 0.5;

/** Width (px) of the run of garment pixels through column `cx` of row `y`, gaps of a few pixels bridged; 0 if none. */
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

/** Median width of the run through the body's centre across the chest band (px), or null without a body or a garment. */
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

/** The top's width across the chest in cm, as drawn in `after` (the try-on) over `before` (the photo); null if unread. */
export function chestWidthCm(before: Uint8ClampedArray, after: Uint8ClampedArray, w: number, h: number, body: Body, statureCm: number): number | null {
  const isGarment = garmentOf(before, after, w, h, body);
  const cmPx = cmPerPx(body, w, h, statureCm);
  const px = isGarment && cmPx ? chestWidthPx(isGarment, w, h, body) : null;
  return px !== null && cmPx ? px * cmPx : null;
}

/** How much wider a garment `roundCm` larger all the way round looks from the front: a round body's width, c / pi. */
export function expectedWidthGainCm(roundCm: number): number {
  return roundCm / Math.PI;
}

export interface Roomier {
  /** Width gain in the photo (cm), size up minus the size picked. */
  gainCm: number;
  /** What the chart says it should be (cm). */
  expectedCm: number;
  /** gainCm / expectedCm: 1 = the photo is as much wider as the garment is; 0 = no wider. */
  ratio: number;
}

export function roomier(widthPickCm: number, widthUpCm: number, chestPickCm: number, chestUpCm: number): Roomier {
  const expectedCm = expectedWidthGainCm(chestUpCm - chestPickCm);
  const gainCm = widthUpCm - widthPickCm;
  return { gainCm, expectedCm, ratio: expectedCm > 0 ? gainCm / expectedCm : 0 };
}
