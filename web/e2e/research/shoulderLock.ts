import type { Body } from '../../src/photos/body';
import { isSkin } from '../../src/tryon/composite';
import { cmPerPx, encodeJpeg, followFabric, garmentParts, pixelsOf, shadowOf } from '../../src/tryon/hemLock';
import { frontal, MIN_FRONTAL } from '../../src/tryon/sleeveLock';
import { armX, lockWidth, type WidthPlan } from '../../src/tryon/widthLock';

export const SHOULDER_ZONE = 0.5;
const VISIBLE = 0.5;
const COLOUR_TOL = 40;
const REACH_CM = 6;
const KEEP_CM = 0.3;
const MIN_ROWS_CM = 3;
const MIN_SHARE = 0.6;
const SKIN_SHARE = 0.01;
const MIN_MOVE_CM = 0.3;
const MAX_MOVE_CM = 2.5;
const TOP_RAMP = 0.3;
const BRIDGE_PX = 2;
const FRAME_PX = 1;
const FRAMED_SHARE = 0.5;

export type ShoulderSkip = 'no landmarks' | 'turned' | 'hidden' | 'same width' | 'too far' | 'no room';

export interface ShoulderRow {
  y: number;
  dir: -1 | 1;
  centre: number;
  edge: number;
  gapEnd: number;
}

export interface ShoulderSide {
  side: -1 | 1;
  zone: number;
  rows: ShoulderRow[];
  reachesEnd: boolean;
  framed: number;
}

export function shoulderMoveCm(shoulderCm: number | undefined, anchorShoulderCm: number | undefined): number | null {
  return shoulderCm && anchorShoulderCm ? (shoulderCm - anchorShoulderCm) / 2 : null;
}

function torsoOf(body: Body, w: number, h: number) {
  if (body.length < 33 || [11, 12, 23, 24].some((i) => body[i].v < VISIBLE)) return null;
  const sh = { x: ((body[11].x + body[12].x) / 2) * w, y: ((body[11].y + body[12].y) / 2) * h };
  const hp = { x: ((body[23].x + body[24].x) / 2) * w, y: ((body[23].y + body[24].y) / 2) * h };
  const len = hp.y - sh.y;
  return len > 10 ? { sh, hp, len } : null;
}

const near = (px: Uint8ClampedArray, i: number, col: number[]) => Math.hypot(px[i] - col[0], px[i + 1] - col[1], px[i + 2] - col[2]) < COLOUR_TOL || shadowOf(px, i, col);
const skinAt = (px: Uint8ClampedArray, i: number) => isSkin(px[i], px[i + 1], px[i + 2]);

export function measureShoulders(
  after: Uint8ClampedArray,
  w: number,
  h: number,
  body: Body,
  cmPx: number,
  col: number[],
): ShoulderSide[] | null {
  const t = torsoOf(body, w, h);
  if (!t) return null;
  const reach = REACH_CM / cmPx;
  const sides: ShoulderSide[] = [];
  for (const dir of [-1, 1] as const) {
    const rows: ShoulderRow[] = [];
    let zone = 0;
    let started = false;
    let reachesEnd = false;
    let framed = 0;
    const y0 = Math.max(0, Math.round(t.sh.y));
    const y1 = Math.min(h - 1, Math.round(t.sh.y + SHOULDER_ZONE * t.len));
    for (let y = y0; y <= y1; y += 1) {
      const arm = armX(body, w, h, dir, y);
      if (arm === null || arm < 0 || arm >= w) {
        if (started) break;
        continue;
      }
      const x0 = Math.round(arm);
      const i0 = (y * w + x0) * 4;
      if (!near(after, i0, col)) {
        if (started) {
          reachesEnd = skinAt(after, i0);
          break;
        }
        continue;
      }
      started = true;
      zone += 1;
      const c = [after[i0], after[i0 + 1], after[i0 + 2]];
      let edge = x0;
      for (let x = x0 + dir; x >= 0 && x < w && Math.abs(x - edge) <= BRIDGE_PX + 1; x += dir) {
        const i = (y * w + x) * 4;
        if (near(after, i, col) || followFabric(after, i, c)) edge = x;
      }
      if (edge <= FRAME_PX || edge >= w - 1 - FRAME_PX) {
        framed += 1;
        continue;
      }
      const f = (y - t.sh.y) / (t.hp.y - t.sh.y);
      const centre = t.sh.x + f * (t.hp.x - t.sh.x);
      const [lo, hi] = [Math.round(Math.min(centre, edge)), Math.round(Math.max(centre, edge))];
      let skin = 0;
      for (let x = lo; x <= hi; x += 1) if (skinAt(after, (y * w + x) * 4)) skin += 1;
      if (skin > SKIN_SHARE * (hi - lo + 1)) continue;
      let gapEnd = edge;
      for (let x = edge + dir; x >= 0 && x < w && dir * (x - edge) <= reach; x += dir) {
        const i = (y * w + x) * 4;
        if (near(after, i, col) || skinAt(after, i)) break;
        gapEnd = x;
      }
      rows.push({ y, dir, centre, edge, gapEnd });
    }
    sides.push({ side: dir, zone, rows, reachesEnd, framed });
  }
  return sides;
}

export function planShoulders(
  after: Uint8ClampedArray,
  w: number,
  h: number,
  body: Body,
  cmPx: number | null,
  col: number[] | null,
  moveCm: number,
): WidthPlan | { skipped: ShoulderSkip } {
  if (!cmPx || !col || !torsoOf(body, w, h)) return { skipped: 'no landmarks' };
  const fr = frontal(body, w, h);
  if (fr === null || fr < MIN_FRONTAL) return { skipped: 'turned' };
  if (Math.abs(moveCm) < MIN_MOVE_CM) return { skipped: 'same width' };
  if (Math.abs(moveCm) > MAX_MOVE_CM) return { skipped: 'too far' };
  const sides = measureShoulders(after, w, h, body, cmPx, col);
  if (!sides) return { skipped: 'no landmarks' };
  const move = moveCm / cmPx;
  const keep = KEEP_CM / cmPx;
  const out: WidthPlan['rows'] = [];
  const shown = sides.filter((s) => !(s.zone > 0 && s.framed >= FRAMED_SHARE * s.zone));
  if (shown.length === 0) return { skipped: 'hidden' };
  for (const s of shown) {
    const need = Math.max(0, move) + keep;
    const zone = s.zone - s.framed;
    const ok = s.rows.filter((r) => s.side * (r.gapEnd - r.edge) >= need && Math.abs(r.edge - r.centre) > 2 * Math.abs(move));
    if (zone <= 0 || ok.length < MIN_ROWS_CM / cmPx || ok.length < MIN_SHARE * zone) return { skipped: 'hidden' };
    const runs: ShoulderRow[][] = [];
    for (const r of ok) {
      const last = runs[runs.length - 1];
      if (last && r.y - last[last.length - 1].y === 1) last.push(r);
      else runs.push([r]);
    }
    const run = runs.reduce((a, b) => (b.length > a.length ? b : a));
    if (run.length < MIN_ROWS_CM / cmPx || run.length < MIN_SHARE * zone) return { skipped: 'hidden' };
    const atEnd = s.reachesEnd && s.rows.length > 0 && run[run.length - 1].y >= s.rows[s.rows.length - 1].y - 1;
    const ramp = Math.max(1, TOP_RAMP * run.length);
    run.forEach((r, i) => {
      const fromTop = Math.min(1, i / ramp);
      const fromBottom = atEnd ? 1 : Math.min(1, (run.length - 1 - i) / ramp);
      out.push({ ...r, to: r.edge + r.dir * move * fromTop * fromBottom });
    });
  }
  if (out.length === 0) return { skipped: 'hidden' };
  return { rows: out, movedCm: Math.round(moveCm * 10) / 10 };
}

export async function applyShoulders(
  image: string,
  photo: string,
  measureOn: string,
  body: Body,
  statureCm: number,
  moveCm: number,
): Promise<{ image: string; movedCm: number } | { skipped: ShoulderSkip }> {
  const bmp = await createImageBitmap(await (await fetch(image)).blob());
  const [W, H] = [bmp.width, bmp.height];
  bmp.close();
  const k = Math.min(1, 640 / W);
  const [w, h] = [Math.round(W * k), Math.round(H * k)];
  const [before, after, small] = await Promise.all([pixelsOf(photo, w, h), pixelsOf(measureOn, w, h), pixelsOf(image, w, h)]);
  const plan = planShoulders(small, w, h, body, cmPerPx(body, w, h, statureCm), garmentParts(before, after, w, h, body)?.col ?? null, moveCm);
  if ('skipped' in plan) return plan;
  return { image: await encodeJpeg(lockWidth(await pixelsOf(image, W, H), W, H, plan, k), W, H), movedCm: plan.movedCm };
}
