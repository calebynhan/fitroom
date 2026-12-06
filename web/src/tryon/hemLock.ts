// Shows the length of the size bought. The try-on model draws a top at the length of whatever the shopper is wearing
// (their own tee 12 cm shorter or longer moved the product's hem 5.7 cm) and never at the size: the same photo for an S
// and an L. This moves the hem of the finished photo to where the size chart puts it on this body, by a smooth vertical
// remap of the torso band: the garment is stretched or compressed and so is the strip under its hem (the top of the
// trousers); nothing is invented. Where the hem goes comes from the shopper's height and their pose landmarks, with
// constants calibrated on UNIQLO's own catalogue photos, which print the model's height and size (24 photos, hem error
// 2.8 cm). Research and numbers: docs/accuracy-research.md (G2, I1-I3); research/accuracy/shapelock.py is the original.
import type { Body } from '../photos/body';
import { changedMask } from './composite';
import { armOf, lockSleeve, MAX_SIDE_GAP_CM, measureSleeve, predictSleeveEnd, SHORT_SLEEVE_CM, sleeveSkip, type Side, type SleeveMeasure } from './sleeveLock';
import { lockWidth, measureWidth, planWidth, type WidthBody, type WidthGarment, type WidthPlan, type WidthSkip } from './widthLock';

/** Shoulder-midpoint to hip-midpoint landmark distance / stature (40 standing UNIQLO models, IQR +-1.5%). */
export const TAU = 0.304;
/** A top's body length (UNIQLO's chart) starts this x stature above the shoulder landmarks' midpoint. */
export const EPS = 0.062;
/** A move this large means the measurement is likely wrong (a tuck, a busy print): the photo stays as drawn. */
export const MAX_MOVE_CM = 8;
const VISIBLE = 0.5;
/** Garment = changed and within this distance of the garment's colour as drawn (RGB). */
const COLOUR_TOL = 40;
/**
 * How far past the garment's edge the hem remap fades out, as a share of the width. Narrow: hands hang right beside
 * the hem, and at 4% (5 cm) the band reached into them and stretched or squashed the fingers with the hem.
 */
const HEM_FEATHER = 0.01;
/** Gaps in a column of garment pixels bridged while walking down to the hem (px at the measuring width). */
const GAP = 3;

type Point = { x: number; y: number };
const at = (body: Body, i: number, w: number, h: number): Point => ({ x: body[i].x * w, y: body[i].y * h });
const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function torso(body: Body, w: number, h: number) {
  if (body.length < 33 || [11, 12, 23, 24].some((i) => body[i].v < VISIBLE)) return null;
  const sh = mid(at(body, 11, w, h), at(body, 12, w, h));
  const hp = mid(at(body, 23, w, h), at(body, 24, w, h));
  const len = Math.hypot(hp.x - sh.x, hp.y - sh.y);
  return len > 10 ? { sh, hp, len, hipWidth: Math.abs(body[23].x - body[24].x) * w } : null;
}

/** Centimetres per pixel of an image w x h from the shoulder-to-hip landmarks and the stated height, or null. */
export function cmPerPx(body: Body, w: number, h: number, statureCm: number): number | null {
  const t = torso(body, w, h);
  return t ? (TAU * statureCm) / t.len : null;
}

/** The row where a top of this body length (cm, from the size chart) ends on this body, or null without landmarks. */
export function predictHemRow(body: Body, w: number, h: number, statureCm: number, lengthCm: number): number | null {
  const t = torso(body, w, h);
  return t ? t.sh.y + ((lengthCm - EPS * statureCm) * t.len) / (TAU * statureCm) : null;
}

export interface HemMeasure {
  /** The hem's row: median bottom edge of the garment across the torso. */
  row: number;
  /** The garment's columns near its hem (the band to remap). */
  x0: number;
  x1: number;
}

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
}

/**
 * Which pixels are the top the try-on drew: `before` = the photo, `after` = the try-on (RGBA, same size). The garment
 * is the pixels that changed in the garment's own colour as drawn (taken from the changed pixels on the torso: a black
 * tee in a dim room is far darker than its catalogue colour). Null when too little of the torso changed.
 */
export function garmentOf(before: Uint8ClampedArray, after: Uint8ClampedArray, w: number, h: number, body: Body): ((x: number, y: number) => boolean) | null {
  return garmentParts(before, after, w, h, body)?.is ?? null;
}

/** garmentOf, with what it is made of: the changed mask (row-major) and the predicate. */
export function garmentParts(
  before: Uint8ClampedArray,
  after: Uint8ClampedArray,
  w: number,
  h: number,
  body: Body,
): { changed: Uint8Array; is: (x: number, y: number) => boolean; grown: (x: number, y: number) => boolean; col: number[] } | null {
  const t = torso(body, w, h);
  if (!t) return null;
  const changed = changedMask(before, after, w, h);
  const x0b = Math.max(0, Math.round(Math.min(body[23].x, body[24].x) * w));
  const x1b = Math.min(w - 1, Math.round(Math.max(body[23].x, body[24].x) * w));
  const y0b = Math.max(0, Math.round(t.sh.y + 0.15 * (t.hp.y - t.sh.y)));
  const y1b = Math.min(h - 1, Math.round(t.hp.y));
  const r: number[] = [];
  const g: number[] = [];
  const b: number[] = [];
  for (let y = y0b; y <= y1b; y += 2) {
    for (let x = x0b; x <= x1b; x += 2) {
      const i = y * w + x;
      if (!changed[i]) continue;
      r.push(after[i * 4]);
      g.push(after[i * 4 + 1]);
      b.push(after[i * 4 + 2]);
    }
  }
  if (r.length < 50) return null;
  const col = [median(r), median(g), median(b)];
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    if (!changed[i]) continue;
    const dr = after[i * 4] - col[0];
    const dg = after[i * 4 + 1] - col[1];
    const db = after[i * 4 + 2] - col[2];
    if (dr * dr + dg * dg + db * db < COLOUR_TOL * COLOUR_TOL) mask[i] = 1;
  }
  growFabric(mask, after, changed, w, h, col);
  const is = (x: number, y: number) => mask[y * w + x] !== 0;
  // reached only along the fabric (not in the one colour): keepTop.ts takes these, never the one-colour pixels, among
  // which the shadow a dark top casts on trousers can fall
  const grown = (x: number, y: number) => mask[y * w + x] === 2;
  return { changed, is, grown, col };
}

/**
 * Grows `mask` (the changed pixels in the garment's one colour) over the rest of the garment: changed pixels reached
 * from it one neighbour at a time, each the same fabric as the pixels it was reached through (followFabric: a small
 * step, almost none of it a change of hue). One colour +-40 for a whole top leaves out what the light takes outside it:
 * on a panel of 16 try-ons (2026-12-06, N12) a sleeve lit from the side read 12 cm for 22, half a red tee beside a
 * window was missing, and no sleeve could be set on any of them. The walk stops where the hue changes: skin, the wall,
 * the warm shadow a dark top casts on khaki trousers; and it stays in the garment's own hue (`col`).
 */
function growFabric(mask: Uint8Array, after: Uint8ClampedArray, changed: Uint8Array, w: number, h: number, col: number[]): void {
  const n = w * h;
  const norm = col[0] * col[0] + col[1] * col[1] + col[2] * col[2];
  // the garment's colour lighter or darker, whatever the path: within HUE_STEP of that line, or GROW_HUE of the pixel's
  // own brightness (a lit red is paler). Step by step alone the walk went from a black tee through the shade beside
  // it and down a forearm the model had drawn darker.
  // a coloured garment where the light falls on it is its colour mixed with white (a red tee lit from a window reads
  // [219, 89, 86] for [180, 29, 41]): a pixel near the plane of the colour and white, with at least LIT_SHARE of the
  // colour in it (the grey wall lies in that plane too, with almost none). Only for clearly coloured garments: on
  // grey, black, navy, olive or beige that plane takes in khaki trousers and the wall.
  const chroma = Math.max(...col) - Math.min(...col);
  const s = col[0] + col[1] + col[2];
  const det = 3 * norm - s * s;
  const lit = (r: number, g: number, b: number) => {
    if (chroma < LIT_CHROMA || !(det > 0)) return false;
    const pc = r * col[0] + g * col[1] + b * col[2];
    const p1 = r + g + b;
    const a = (3 * pc - s * p1) / det; // r g b ~ a * col + white * (1, 1, 1)
    const white = (norm * p1 - s * pc) / det;
    if (a < LIT_SHARE) return false;
    const d = [r - a * col[0] - white, g - a * col[1] - white, b - a * col[2] - white];
    return d[0] * d[0] + d[1] * d[1] + d[2] * d[2] < LIT_STEP * LIT_STEP;
  };
  const sameHue = (j: number) => {
    const [r, g, b] = [after[j * 4], after[j * 4 + 1], after[j * 4 + 2]];
    const along = r * col[0] + g * col[1] + b * col[2];
    const size = r * r + g * g + b * b;
    return size - (norm > 0 ? (along * along) / norm : 0) < Math.max(HUE_STEP * HUE_STEP, GROW_HUE * GROW_HUE * size) || lit(r, g, b);
  };
  const ref = new Float32Array(n * 3);
  const queue = new Int32Array(n);
  let tail = 0;
  for (let i = 0; i < n; i += 1) {
    if (!mask[i]) continue;
    ref.set([after[i * 4], after[i * 4 + 1], after[i * 4 + 2]], i * 3);
    queue[tail++] = i;
  }
  const c = [0, 0, 0];
  for (let head = 0; head < tail; head += 1) {
    const i = queue[head];
    const x = i % w;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j < 0 || j >= n || mask[j] || !changed[j] || !sameHue(j)) continue;
      c[0] = ref[i * 3];
      c[1] = ref[i * 3 + 1];
      c[2] = ref[i * 3 + 2];
      if (!followFabric(after, j * 4, c)) continue;
      mask[j] = 2;
      ref.set(c, j * 3);
      queue[tail++] = j;
    }
  }
}

/**
 * Is the pixel at `i` (an index into RGBA `px`) a shade of the garment's colour `col`: within its tolerance, and the
 * same hue? The shadow a dark top casts on khaki or beige trousers is as dark as the top but warm, and is not; black
 * or navy trousers under a black top are.
 */
function shadeOf(px: Uint8ClampedArray, i: number, col: number[]): boolean {
  const d = [px[i] - col[0], px[i + 1] - col[1], px[i + 2] - col[2]];
  const step = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  if (step >= COLOUR_TOL * COLOUR_TOL) return false;
  const norm = col[0] * col[0] + col[1] * col[1] + col[2] * col[2];
  const along = d[0] * col[0] + d[1] * col[1] + d[2] * col[2];
  return step - (norm > 0 ? (along * along) / norm : 0) < HUE_STEP * HUE_STEP;
}

/** How much of rows `y0`..`y1`, columns `x0`..`x1` of `px` is a shade of `col` (0-1; 0 for an empty strip). */
function shadeShare(px: Uint8ClampedArray, w: number, h: number, y0: number, y1: number, x0: number, x1: number, col: number[], except?: Uint8ClampedArray): number {
  let n = 0;
  let total = 0;
  for (let y = Math.max(0, Math.round(y0)); y <= Math.min(h - 1, Math.round(y1)); y += 1) {
    for (let x = Math.max(0, Math.ceil(x0)); x <= Math.min(w - 1, Math.floor(x1)); x += 1) {
      total += 1;
      const i = (y * w + x) * 4;
      if (shadeOf(px, i, col) && !(except && shadeOf(except, i, col))) n += 1;
    }
  }
  return total > 0 ? n / total : 0;
}

/**
 * The strip under a hem that says whether the hem is an edge one can see: from 1% to 5.5% of the shoulder-to-hip
 * length below it (0.5 to 3 cm). More than this share of it in the garment's own colour = no edge there.
 */
const UNDER = [0.01, 0.055] as const;
const UNDER_SHARE = 0.5;

/** Growing the garment over its lit and shaded parts: how far a pixel's hue may be from the garment's, as a share of its brightness. */
const GROW_HUE = 0.14;
/** A lit coloured garment: its colour mixed with white, within LIT_STEP (RGB) of that, LIT_SHARE of the colour at least,
 * for garments with this much chroma (max - min channel) or more. */
const LIT_CHROMA = 60;
const LIT_SHARE = 0.3;
const LIT_STEP = 14;
/** Following the fabric: a pixel belongs when it is within this of the colour just before it (RGB) ... */
const FABRIC_STEP = 24;
/** ... and no more than this of that step is a change of hue (the part that isn't the same colour lighter or darker). */
const HUE_STEP = 12;

/**
 * Is the pixel at `i` (an index into RGBA `px`) the same fabric as the running colour `c`? If so `c` moves towards it.
 * Light changes a fabric's brightness, gradually; what lies beside or under it differs in hue even when it is as dark
 * (the shadow a black tee casts on khaki trousers: within 20 of the tee in RGB, 18 of that hue).
 */
export function followFabric(px: Uint8ClampedArray, i: number, c: number[]): boolean {
  const d = [px[i] - c[0], px[i + 1] - c[1], px[i + 2] - c[2]];
  const step = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  if (step >= FABRIC_STEP * FABRIC_STEP) return false;
  const norm = c[0] * c[0] + c[1] * c[1] + c[2] * c[2];
  const along = d[0] * c[0] + d[1] * c[1] + d[2] * c[2];
  if (step - (norm > 0 ? (along * along) / norm : 0) >= HUE_STEP * HUE_STEP) return false;
  for (let k = 0; k < 3; k += 1) c[k] += 0.3 * d[k];
  return true;
}

/** Is the pixel at `i` the fabric of colour `c` in shadow: darker, the same hue? (Any dark pixel, for a dark fabric.) */
export function shadowOf(px: Uint8ClampedArray, i: number, c: number[]): boolean {
  const norm = c[0] * c[0] + c[1] * c[1] + c[2] * c[2];
  if (!(norm > 0)) return false;
  const along = px[i] * c[0] + px[i + 1] * c[1] + px[i + 2] * c[2];
  if (along >= norm) return false;
  return px[i] * px[i] + px[i + 1] * px[i + 1] + px[i + 2] * px[i + 2] - (along * along) / norm < HUE_STEP * HUE_STEP;
}

/**
 * Where the garment's run in row `y` really ends, walking on from `edge` in direction `dir` (-1 left, 1 right). One
 * colour for the whole garment stops short where the light changes across it: a tee lit from one side came out 62 at
 * that edge and 21 at the other, the lit 4.6 cm fell outside the tolerance, and that strip stayed behind when the hem
 * moved (a step in the hem). So past the run the walk follows the fabric itself: changed pixels whose colour is close
 * to the pixels just before them. It stops at the first jump: the shadow line beside an arm, skin, the background.
 */
function sameFabric(after: Uint8ClampedArray, changed: Uint8Array, w: number, y: number, edge: number, dir: -1 | 1): number {
  const c = [0, 1, 2].map((k) => after[(y * w + edge) * 4 + k]);
  let end = edge;
  for (let x = edge + dir; x >= 0 && x < w && Math.abs(x - end) <= GAP; x += dir) {
    const i = y * w + x;
    if (changed[i] && followFabric(after, i * 4, c)) end = x;
  }
  return end;
}

/**
 * Where the top the try-on drew ends (see garmentOf). Null when it can't be told (too little garment, or trousers of
 * the same colour carry it past the hips).
 */
export function measureHem(before: Uint8ClampedArray, after: Uint8ClampedArray, w: number, h: number, body: Body): HemMeasure | null {
  const t = torso(body, w, h);
  const parts = garmentParts(before, after, w, h, body);
  if (!t || !parts) return null;
  const garment = parts.is;
  const cx = Math.round((t.sh.x + t.hp.x) / 2);
  const half = Math.max(4, Math.round(0.35 * t.hipWidth));
  const start = Math.round(t.sh.y + 0.5 * (t.hp.y - t.sh.y));
  const edges: number[] = [];
  let tried = 0;
  for (let x = cx - half; x <= cx + half; x += 2) {
    if (x < 0 || x >= w) continue;
    tried += 1;
    let y = start;
    while (y < start + 4 && !garment(x, y)) y += 1;
    if (!garment(x, y)) continue;
    let last = y;
    for (let yy = y + 1; yy < h && yy - last <= GAP; yy += 1) if (garment(x, yy)) last = yy;
    edges.push(last);
  }
  if (tried === 0 || edges.length < 0.4 * tried) return null;
  const row = median(edges);
  if (row > t.hp.y + 1.3 * t.len) return null; // trousers of the same colour: no hem to find
  // The garment's columns near its hem: its own run through the body's centre, row by row. Not every garment-coloured
  // pixel in reach: a few stray ones beside the arms once widened the band over both hands, which then moved with the hem.
  const gap = Math.max(GAP, Math.round(0.02 * w));
  const lefts: number[] = [];
  const rights: number[] = [];
  for (let y = Math.max(0, Math.round(row - 0.06 * h)); y <= Math.min(h - 1, Math.round(row)); y += 1) {
    let seed = -1;
    for (let dx = 0; dx <= half && seed < 0; dx += 1) {
      if (cx + dx < w && garment(cx + dx, y)) seed = cx + dx;
      else if (cx - dx >= 0 && garment(cx - dx, y)) seed = cx - dx;
    }
    if (seed < 0) continue;
    let left = seed;
    for (let x = seed - 1; x >= 0 && left - x <= gap; x -= 1) if (garment(x, y)) left = x;
    let right = seed;
    for (let x = seed + 1; x < w && x - right <= gap; x += 1) if (garment(x, y)) right = x;
    lefts.push(sameFabric(after, parts.changed, w, y, left, -1));
    rights.push(sameFabric(after, parts.changed, w, y, right, 1));
  }
  if (lefts.length === 0) return null;
  const x0 = median(lefts);
  const x1 = median(rights);
  if (!(x1 > x0)) return null;
  // What lies under it must not be the garment's own colour. The reading is the lower edge of what the try-on changed
  // in that colour, and over trousers of that colour in the shopper's photo that is where their own top ended, not where
  // this one does: a longer top drawn over them changes nothing there, and under a shorter one the model paints
  // trousers, which count as changed. (Black tee, black or navy jeans in the photo: the reading sat 3 cm under the hem.)
  if (shadeShare(after, w, h, row + UNDER[0] * t.len, row + UNDER[1] * t.len, x0, x1, parts.col) > UNDER_SHARE) return null;
  return { row, x0, x1 };
}

/**
 * A hanging hand, either side of its wrist landmark (cm), and the clear space kept between it and the hem's remap. Seen
 * from the front a hanging hand is about 6 cm wide; a wider allowance (4.5 + 1) left the garment's corner beside a hand
 * on the hip unmoved: a notch when the hem went up, a sliver of trousers when it went down.
 */
const HAND_HALF_CM = 3;
const HAND_CLEAR_CM = 0.5;

/**
 * The columns the hem's remap must stay inside so that it never touches a hand: hands hang right beside the hem (often
 * against the hip), and anything in the band is stretched or squashed with it. `cmPx` = cm per pixel of this image.
 */
export function handLimits(body: Body, w: number, h: number, cmPx: number): { left: number; right: number } {
  const t = torso(body, w, h);
  const limits = { left: -Infinity, right: Infinity };
  if (!t) return limits;
  const cx = (t.sh.x + t.hp.x) / 2;
  const half = (HAND_HALF_CM + HAND_CLEAR_CM) / cmPx;
  for (const i of [15, 16]) {
    if (body[i].v < VISIBLE || body[i].y * h < t.sh.y) continue; // a raised hand is nowhere near the hem
    const x = body[i].x * w;
    if (x < cx) limits.left = Math.max(limits.left, x + half);
    else limits.right = Math.min(limits.right, x - half);
  }
  return limits;
}

/** The hem counts as redrawn when more than this share of the garment just above it differs between the two photos. */
const REDRAWN_SHARE = 0.1;

/**
 * With trousers on as well, the hem is read on the photo wearing only the top (`top`) and moved on the finished one
 * (`finished`; RGBA, same size as the photo `before`): is it still there? Reading the hem again on the finished photo
 * can't answer this: on a real run the tee's shadow on light trousers read as tee, 2.7 cm below the hem the trousers
 * pass had redrawn. So two checks around the hem as read. Above it: the garment's own pixels in the 3 cm over the hem
 * (the garment's, so that under a hem that isn't level the new trousers beside it don't count) are as they were.
 * Below it: no new strip in the garment's colour, which would be the top drawn longer; when that colour goes on far
 * below the hem it is the trousers' colour, and the reading stands. The trousers pass keeps the top (keepTop.ts), so
 * this only fails for a photo made without that (no landmarks at the time, a hem it couldn't read).
 */
export function sameHem(
  before: Uint8ClampedArray,
  top: Uint8ClampedArray,
  finished: Uint8ClampedArray,
  w: number,
  h: number,
  body: Body,
  hem: HemMeasure,
  cmPx: number,
): boolean {
  const t = torso(body, w, h);
  const parts = garmentParts(before, top, w, h, body);
  if (!t || !parts) return false;
  const changed = changedMask(top, finished, w, h);
  const y0 = Math.max(1, Math.round(hem.row - 3 / cmPx));
  const y1 = Math.min(h - 2, Math.round(hem.row - 0.4 / cmPx));
  const x0 = Math.max(1, Math.ceil(hem.x0 + 1 / cmPx));
  const x1 = Math.min(w - 2, Math.floor(hem.x1 - 1 / cmPx));
  let n = 0;
  let total = 0;
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      if (!parts.is(x, y)) continue;
      total += 1;
      n += changed[y * w + x];
    }
  }
  if (total === 0 || n > REDRAWN_SHARE * total) return false;
  const under = (from: number, to: number, except?: Uint8ClampedArray) => shadeShare(finished, w, h, hem.row + from, hem.row + to, x0, x1, parts.col, except);
  const grown = under(UNDER[0] * t.len, UNDER[1] * t.len, top) > UNDER_SHARE;
  return !grown || under(8 / cmPx, 11 / cmPx) > UNDER_SHARE;
}

/** `redrawn`: the trousers pass changed the top's hem, so the reading from the top-only photo no longer holds. */
export type SkipReason = 'no landmarks' | 'no hem' | 'tucked' | 'hands' | 'too far' | 'redrawn';

/** Why the hem shouldn't be moved, or null when it can be. Rules from the calibration's exclusions (G2). */
export function skipReason(body: Body, w: number, h: number, hem: HemMeasure | null, target: number | null, cmPx: number | null): SkipReason | null {
  const t = torso(body, w, h);
  if (!t || target === null || cmPx === null) return 'no landmarks';
  if (!hem) return 'no hem';
  // a tucked hem sits at the waistband, above the hip joints, where the chart puts it below
  if (hem.row < t.hp.y - 0.05 * t.len && target > t.hp.y) return 'tucked';
  // hands clasped in front of the hem: the garment mask stops at the hands
  const xs = [body[11].x * w, body[12].x * w].sort((a, b) => a - b);
  for (const i of [15, 16]) {
    const p = at(body, i, w, h);
    if (body[i].v > VISIBLE && p.x > xs[0] && p.x < xs[1] && p.y > t.sh.y + 0.4 * t.len && p.y < hem.row + 0.08 * t.len) return 'hands';
  }
  if (Math.abs(target - hem.row) * cmPx > MAX_MOVE_CM) return 'too far';
  // hands against the hips covering much of the hem: too little of it is left to move
  const limits = handLimits(body, w, h, cmPx);
  if (Math.min(hem.x1, limits.right) - Math.max(hem.x0, limits.left) < 0.6 * (hem.x1 - hem.x0)) return 'hands';
  return null;
}

/**
 * The image with its hem moved from row `from` to `to` inside columns [x0, x1] (RGBA, w x h). Rows above `top` stay;
 * below the hem a strip of the trousers is stretched or compressed to make room; the band fades into the untouched image
 * over a few columns each side. `limits`: columns it must stay inside (handLimits); there it fades out inside the band.
 */
export function lockHem(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  from: number,
  to: number,
  x0: number,
  x1: number,
  top: number,
  limits: { left: number; right: number } = { left: -Infinity, right: Infinity },
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(data);
  const d = to - from;
  const below = Math.min(h - 1, Math.round(Math.max(from, to) + Math.max(3 * Math.abs(d), 0.06 * h)));
  const feather = Math.max(3, Math.round(HEM_FEATHER * w));
  // where the remap's weight reaches zero on each side: just past the garment's edge, or at a hand
  const zeroLeft = Math.max(x0 - feather, limits.left);
  const zeroRight = Math.min(x1 + feather, limits.right);
  if (!(zeroRight - zeroLeft > 2 * feather)) return out;
  const xa = Math.max(0, Math.floor(zeroLeft));
  const xb = Math.min(w - 1, Math.ceil(zeroRight));
  const yTop = Math.max(0, Math.round(top));
  for (let y = yTop; y <= below; y += 1) {
    const src =
      y <= to
        ? yTop + ((y - yTop) * (from - yTop)) / Math.max(to - yTop, 1)
        : from + ((y - to) * (below - from)) / Math.max(below - to, 1);
    const ya = Math.min(h - 1, Math.max(0, Math.floor(src)));
    const yb = Math.min(h - 1, ya + 1);
    const ty = src - Math.floor(src);
    for (let x = xa; x <= xb; x += 1) {
      const wx = Math.min(1, Math.max(0, Math.min(x - zeroLeft, zeroRight - x) / feather));
      if (wx <= 0) continue;
      const o = (y * w + x) * 4;
      const a = (ya * w + x) * 4;
      const b = (yb * w + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        const warped = data[a + c] * (1 - ty) + data[b + c] * ty;
        out[o + c] = Math.round(data[o + c] * (1 - wx) + warped * wx);
      }
    }
  }
  return out;
}

/** With the sleeves set, the hem's remap needs at least this much garment under them (cm), and 3x its own move. */
export const MIN_HEM_STRIP_CM = 12;

export interface SleeveMove {
  side: Side;
  measure: SleeveMeasure;
}

/**
 * The pixels with the top at its size. Sleeves first: their readings are of the image as drawn. Then the sides
 * (widthLock.ts), which stop short of the arms. Then the hem, whose remap starts under the sleeve ends, so it can't move
 * them (started higher, a 7 cm hem move dragged the sleeve ends down by a size step and slanted them where the arms hang
 * against the body), across the garment as wide as the sides left it. `hem`, `target`, the sleeve measures,
 * `sleeves.to` and the width plan are in pixels of the measuring size; the image is 1 / k times that; `cmPx` = cm per
 * measuring pixel. Sleeves stay as drawn when the hem would be left too little garment to remap; without a hem
 * (`hem` or `target` null: tucked, say) only the sides can move.
 */
export function applyTopLock(
  data: Uint8ClampedArray,
  W: number,
  H: number,
  body: Body,
  hem: HemMeasure | null,
  target: number | null,
  k: number,
  cmPx: number,
  sleeves?: { moves: SleeveMove[]; to: number },
  width?: WidthPlan,
): { data: Uint8ClampedArray<ArrayBuffer>; sleeves: boolean } {
  const t = torso(body, W, H);
  let top = t ? t.sh.y + 0.25 * (t.hp.y - t.sh.y) : 0;
  let out = data;
  let done = false;
  const arms = sleeves && hem && target !== null ? sleeves.moves.map((m) => ({ m, arm: armOf(body, W, H, m.side) })) : [];
  if (sleeves && hem && target !== null && arms.length > 0 && arms.every((a) => a.arm)) {
    // the lowest row a sleeve end reaches, before or after, across its band; plus 1 cm
    const under =
      Math.max(
        ...arms.map(({ m, arm }) => arm!.sy + (Math.max(m.measure.end, sleeves.to) / k) * arm!.uy + (Math.max(m.measure.outer, m.measure.inner) / k) * Math.abs(arm!.ux)),
      ) +
      1 / (cmPx * k);
    const roomCm = (Math.min(hem.row, target) / k - Math.max(top, under)) * cmPx * k;
    if (roomCm >= Math.max(MIN_HEM_STRIP_CM, 3 * Math.abs(target - hem.row) * cmPx)) {
      for (const { m, arm } of arms) out = lockSleeve(out, W, H, arm!, m.measure, sleeves.to, 1 / k);
      top = Math.max(top, under);
      done = true;
    }
  }
  if (width) out = lockWidth(out, W, H, width, k);
  if (!hem || target === null) return { data: out === data ? new Uint8ClampedArray(data) : (out as Uint8ClampedArray<ArrayBuffer>), sleeves: false };
  const [x0, x1] = width ? widenedHem(hem, width) : [hem.x0, hem.x1];
  return { data: lockHem(out, W, H, hem.row / k, target / k, x0 / k, x1 / k, top, handLimits(body, W, H, cmPx * k)), sleeves: done };
}

/** The hem's columns once the sides have moved: each end moves with its side's row at the hem, if that side reached it. */
function widenedHem(hem: HemMeasure, width: WidthPlan): [number, number] {
  const at = (dir: -1 | 1) => {
    const near = width.rows.filter((r) => r.dir === dir && Math.abs(r.y - hem.row) <= 2);
    return near.length ? near.reduce((a, r) => a + (r.to - r.edge), 0) / near.length : 0;
  };
  return [hem.x0 + at(-1), hem.x1 + at(1)];
}

/** What the top's sides need to be set at a size (widthLock.ts): the body, the size's garment, the size the try-on shows. */
export interface TopWidth {
  body: WidthBody;
  garment: WidthGarment;
  /** Garment chest (cm) of the size the try-on is taken to show: the chart size. */
  anchorChestCm: number;
}

/**
 * `hem`: the hem was moved (by `movedCm`); `sleeves`: both short sleeves too; `widthCm`: the sides moved by that much
 * each (+ = wider; null = left as drawn, `widthSkip` says why). `width`, `height`: the photo's size in pixels. Skipped
 * only when nothing moved; `skipped` is then the hem's reason.
 */
export type HemLock =
  | {
      image: string;
      /** The hem moved to the size (false: only the sides were set, the hem stays as drawn for `hemSkip`). */
      hem: boolean;
      hemSkip?: SkipReason;
      movedCm: number;
      sleeves: boolean;
      /** Each side's move, cm (+ = wider); 0 = the chart size's width already; null = the sides stay as drawn (`widthSkip`). */
      widthCm: number | null;
      widthSkip?: WidthSkip;
      width: number;
      height: number;
    }
  | { skipped: SkipReason };

/** A part of the photo, as shares of its width and height; `aspect` = its width / height in pixels. */
export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
  aspect: number;
}

/**
 * The part of the photo that shows a top's length: from under the chin (the collar is in, the face is not cut in half)
 * to mid-thigh with the arms in, about 3:4. A whole full-length photo side by side makes a 3 cm difference in hem a few
 * pixels; here it is about twice as large. The longest size's hem is inside it for any height (0.75 torso lengths
 * below the hips; the chart's longest reaches ~0.4).
 */
export function torsoCrop(body: Body, w: number, h: number): Crop | null {
  const t = torso(body, w, h);
  if (!t) return null;
  const ch = Math.min(h, 1.97 * t.len);
  const cw = Math.min(w, 0.75 * ch);
  const y = Math.min(Math.max(0, t.sh.y - 0.22 * t.len), h - ch);
  const x = Math.min(Math.max(0, (t.sh.x + t.hp.x) / 2 - cw / 2), w - cw);
  return { x: x / w, y: y / h, w: cw / w, h: ch / h, aspect: cw / ch };
}

/** Measuring is done at this width (the try-on draws at most 576 wide anyway); the remap at the photo's own size. */
const MEASURE_W = 640;

async function pixelsOf(src: string, w: number, h: number): Promise<Uint8ClampedArray> {
  const bmp = await createImageBitmap(await (await fetch(src)).blob());
  try {
    const c = new OffscreenCanvas(w, h);
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h).data;
  } finally {
    bmp.close();
  }
}

/**
 * `image` (the finished try-on, the photo's own size) with the top's hem where a top of `lengthCm` ends on this body.
 * `photo` = the photo the try-on started from, `body` = its landmarks. `measureOn` = where to read the hem the model
 * drew: the photo wearing only the top (the finished one may have trousers in the top's colour under it); same size.
 * `sleeveCm`: the size's sleeve length from the centre back; short sleeves are moved to it as well (sleeveLock.ts), both
 * or neither: one sleeve at the size and one as drawn would look wrong. `width`: the sides are set at the size too
 * (widthLock.ts), also when the hem can't be (a tucked top).
 */
export async function lockTopHem(
  image: string,
  photo: string,
  body: Body,
  statureCm: number,
  lengthCm: number,
  measureOn = image,
  sleeveCm?: number,
  width?: TopWidth,
): Promise<HemLock> {
  const bmp = await createImageBitmap(await (await fetch(image)).blob());
  const [W, H] = [bmp.width, bmp.height];
  bmp.close();
  const k = Math.min(1, MEASURE_W / W);
  const [w, h] = [Math.round(W * k), Math.round(H * k)];
  const [before, after] = await Promise.all([pixelsOf(photo, w, h), pixelsOf(measureOn, w, h)]);
  const target = predictHemRow(body, w, h, statureCm, lengthCm);
  const cmPx = cmPerPx(body, w, h, statureCm);
  const hem = measureHem(before, after, w, h, body);
  let skip = skipReason(body, w, h, hem, target, cmPx);
  if (!skip && measureOn !== image && !sameHem(before, after, await pixelsOf(image, w, h), w, h, body, hem!, cmPx!)) skip = 'redrawn';
  const hemOk = skip === null;
  // the sides, read on the photo wearing only the top, above its hem: where the hem can be read, or the top is tucked,
  // or the hem can't be moved for the hands or the distance; not where there's no hem to stop at or it was redrawn
  let widthPlan: WidthPlan | undefined;
  let widthSkip: WidthSkip | undefined;
  if (width) {
    if (hemOk || skip === 'tucked' || skip === 'too far' || skip === 'hands') {
      const measure = measureWidth(before, after, w, h, body, cmPx!, hemOk ? hem!.row : undefined);
      const wp = planWidth(measure, body, w, h, cmPx, width.body, width.garment, width.anchorChestCm);
      if ('skipped' in wp) widthSkip = wp.skipped;
      else widthPlan = wp;
    } else widthSkip = skip === 'redrawn' ? 'redrawn' : skip === 'no hem' ? 'no hem' : 'no landmarks';
  }
  // 'same width': the sides are already where the size puts them (the chart size itself): set, nothing to move
  const widthSet = Boolean(widthPlan) || widthSkip === 'same width';
  if (!hemOk && !widthSet) return { skipped: skip! };
  let plan: { moves: SleeveMove[]; to: number } | undefined;
  const parts = hemOk && sleeveCm !== undefined && sleeveCm < SHORT_SLEEVE_CM ? garmentParts(before, after, w, h, body) : null;
  if (parts && sleeveCm !== undefined) {
    const to = predictSleeveEnd(statureCm, sleeveCm, cmPx!);
    const centre = (body[11].x + body[12].x + body[23].x + body[24].x) / 4;
    const moves = (['left', 'right'] as const).map((side) => {
      const arm = armOf(body, w, h, side);
      const measure = arm ? measureSleeve(parts.is, w, h, arm, cmPx!, centre * w, { px: after, changed: parts.changed }) : null;
      return measure && !sleeveSkip(body, w, h, side, measure, to, cmPx!) ? { side, measure } : null;
    });
    const [left, right] = moves;
    // both readable, and agreeing with each other: a tee's sleeves end at about the same place
    if (left && right && Math.abs(left.measure.end - right.measure.end) * cmPx! <= MAX_SIDE_GAP_CM) plan = { moves: [left, right], to };
  }
  const { data: locked, sleeves } = applyTopLock(await pixelsOf(image, W, H), W, H, body, hemOk ? hem : null, hemOk ? target : null, k, cmPx!, plan, widthPlan);
  const c = new OffscreenCanvas(W, H);
  c.getContext('2d')!.putImageData(new ImageData(locked, W, H), 0, 0);
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return {
    image: `data:image/jpeg;base64,${btoa(binary)}`,
    hem: hemOk,
    ...(hemOk ? {} : { hemSkip: skip! }),
    movedCm: hemOk ? Math.round((target! - hem!.row) * cmPx! * 10) / 10 : 0,
    sleeves,
    widthCm: widthPlan ? widthPlan.movedCm : widthSet ? 0 : null,
    ...(widthSkip && !widthSet ? { widthSkip } : {}),
    width: W,
    height: H,
  };
}
