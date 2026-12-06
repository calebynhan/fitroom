import type { Body } from '../photos/body';
import { isSkin } from './composite';
import { garmentParts, followFabric, shadowOf } from './hemLock';
import { frontal, MIN_FRONTAL } from './sleeveLock';

export const KAPPA_W = 0.9;
export const GAP0_CM = 0.5;
export const MAX_WIDTH_MOVE_CM = 4;
export const MIN_GAP_CM = 1.5;
const KEEP_GAP_CM = 0.3;
const REACH_CM = 10;
const ARM_REACH_CM = 7;
const MIN_ROWS_CM = 4;
const SMOOTH_CM = 1.5;
const JUMP_CM = 0.8;
const MIN_RUN_CM = 2;
const MAX_SLOPE = 1;
const MAX_STRETCH = 0.5;
const BRIDGE_CM = 1.5;
const VISIBLE = 0.5;
const COLOUR_TOL = 40;

const ROWS = { chest: 0.241, waist: 0.679, hips: 0.998 } as const;
const DEPTH = { chest: [-3.96, 0.2772], waist: [-4.19, 0.2974], hips: [-7.17, 0.3115] } as const;

export interface WidthBody {
  chestCm: number;
  waistCm: number;
  hipsCm: number;
}

export interface WidthGarment {
  chestCm: number;
  taperCm: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const breadthOf = (part: keyof typeof DEPTH, round: number) => {
  const depth = DEPTH[part][0] + DEPTH[part][1] * round;
  return (round - Math.PI * depth) / 2 + depth;
};

function alongBody(t: number, at: { chest: number; waist: number; hips: number }): number {
  if (t <= ROWS.chest) return at.chest;
  if (t <= ROWS.waist) return at.chest + ((t - ROWS.chest) / (ROWS.waist - ROWS.chest)) * (at.waist - at.chest);
  if (t <= ROWS.hips) return at.waist + ((t - ROWS.waist) / (ROWS.hips - ROWS.waist)) * (at.hips - at.waist);
  return at.hips;
}

export function bodyBreadthCm(t: number, body: WidthBody): number {
  return alongBody(t, { chest: breadthOf('chest', body.chestCm), waist: breadthOf('waist', body.waistCm), hips: breadthOf('hips', body.hipsCm) });
}

const wornWidth = (breadth: number, round: number, garmentRound: number) =>
  breadth + 2 * GAP0_CM + (KAPPA_W * Math.max(0, garmentRound - round - 2 * Math.PI * GAP0_CM)) / 2;

export function targetWidthCm(t: number, body: WidthBody, garment: WidthGarment): number {
  const taper = garment.taperCm * clamp01((t - ROWS.chest) / (ROWS.waist - ROWS.chest));
  const hanging = wornWidth(breadthOf('chest', body.chestCm), body.chestCm, garment.chestCm) - taper / 2;
  const round = alongBody(t, { chest: body.chestCm, waist: body.waistCm, hips: body.hipsCm });
  const pushed = wornWidth(bodyBreadthCm(t, body), round, garment.chestCm - taper);
  return Math.min((garment.chestCm - taper) / 2, Math.max(hanging, pushed));
}

export interface SideRow {
  y: number;
  dir: -1 | 1;
  centre: number;
  edge: number;
  gapEnd: number;
}

export interface WidthMeasure {
  rows: SideRow[];
  colour: number[];
  bottom: number;
}

type Torso = { sh: { x: number; y: number }; hp: { x: number; y: number }; len: number };

function torsoOf(body: Body, w: number, h: number): Torso | null {
  if (body.length < 33 || [11, 12, 23, 24].some((i) => body[i].v < VISIBLE)) return null;
  const sh = { x: ((body[11].x + body[12].x) / 2) * w, y: ((body[11].y + body[12].y) / 2) * h };
  const hp = { x: ((body[23].x + body[24].x) / 2) * w, y: ((body[23].y + body[24].y) / 2) * h };
  const len = Math.hypot(hp.x - sh.x, hp.y - sh.y);
  return len > 10 ? { sh, hp, len } : null;
}

export function armX(body: Body, w: number, h: number, dir: -1 | 1, y: number): number | null {
  const chain = (dir === 1 ? [11, 13, 15] : [12, 14, 16]).map((i) => body[i]);
  if (chain.some((p) => p.v < VISIBLE)) return null;
  const [, e, wr] = chain;
  const pts = [...chain.map((p) => ({ x: p.x * w, y: p.y * h })), { x: (wr.x + 0.6 * (wr.x - e.x)) * w, y: (wr.y + 0.6 * (wr.y - e.y)) * h }];
  for (let k = 0; k < pts.length - 1; k += 1) {
    const [a, b] = [pts[k], pts[k + 1]];
    if (y >= Math.min(a.y, b.y) && y <= Math.max(a.y, b.y) && a.y !== b.y) return a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x);
  }
  return null;
}

export function measureWidth(
  before: Uint8ClampedArray,
  after: Uint8ClampedArray,
  w: number,
  h: number,
  body: Body,
  cmPx: number,
  maxY = h - 1,
): WidthMeasure | null {
  const t = torsoOf(body, w, h);
  const parts = garmentParts(before, after, w, h, body);
  if (!t || !parts) return null;
  const garment = parts.is;
  const col = parts.col;
  const bridge = Math.max(3, Math.round(0.01 * w));
  const minGap = MIN_GAP_CM / cmPx;
  const reach = REACH_CM / cmPx;
  const hipHalf = Math.abs(body[23].x - body[24].x) * w * 0.35;
  const arms = armSegments(body, w, h);
  const armReach = ARM_REACH_CM / cmPx;
  const isArm = (x: number, y: number) => isSkinAt(after, y * w + x) && distanceTo(arms, x, y) < armReach;
  const rows: SideRow[] = [];
  let bottom = -1;
  const garmentShade = (i: number) => {
    const d = [0, 1, 2].map((k) => after[i * 4 + k] - col[k]);
    return d[0] * d[0] + d[1] * d[1] + d[2] * d[2] < COLOUR_TOL * COLOUR_TOL;
  };
  const y0 = Math.max(0, Math.round(t.sh.y + 0.2 * (t.hp.y - t.sh.y)));
  for (let y = y0; y <= Math.min(h - 1, maxY); y += 1) {
    const f = (y - t.sh.y) / (t.hp.y - t.sh.y);
    const cx = t.sh.x + f * (t.hp.x - t.sh.x);
    let seed = -1;
    for (let dx = 0; dx <= hipHalf && seed < 0; dx += 1) {
      const a = Math.round(cx + dx);
      const b = Math.round(cx - dx);
      if (a < w && garment(a, y)) seed = a;
      else if (b >= 0 && garment(b, y)) seed = b;
    }
    if (seed < 0) {
      if (f > 0.6) break;
      continue;
    }
    bottom = y;
    for (const dir of [-1, 1] as const) {
      let edge = seed;
      for (let x = seed + dir; x >= 0 && x < w && Math.abs(x - edge) <= bridge; x += dir) if (garment(x, y)) edge = x;
      const c = [0, 1, 2].map((k) => after[(y * w + edge) * 4 + k]);
      for (let x = edge + dir; x >= 0 && x < w && Math.abs(x - edge) <= 1; x += dir) if (parts.changed[y * w + x] && followFabric(after, (y * w + x) * 4, c) && !isArm(x, y)) edge = x;
      const arm = armX(body, w, h, dir, y);
      const limit = arm === null ? edge + dir * reach : arm;
      if (dir * (limit - edge) < minGap) continue;
      let gapEnd = edge;
      for (let x = edge + dir; x >= 0 && x < w && dir * (limit - x) > 0 && dir * (x - edge) <= reach; x += dir) {
        const i = y * w + x;
        if (garment(x, y) || garmentShade(i) || isArm(x, y) || (parts.changed[i] && shadowOf(after, i * 4, col))) break;
        gapEnd = x;
      }
      if (dir * (gapEnd - edge) >= minGap) rows.push({ y, dir, centre: cx, edge, gapEnd });
    }
  }
  return { rows, colour: col, bottom };
}

function isSkinAt(px: Uint8ClampedArray, i: number): boolean {
  return isSkin(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
}

export function armSegments(body: Body, w: number, h: number): [number, number, number, number][] {
  const segs: [number, number, number, number][] = [];
  for (const [s, e, wr] of [
    [11, 13, 15],
    [12, 14, 16],
  ]) {
    const p = [s, e, wr].map((i) => (body[i] && body[i].v >= VISIBLE ? { x: body[i].x * w, y: body[i].y * h } : null));
    if (p[0] && p[1]) segs.push([p[0].x, p[0].y, p[1].x, p[1].y]);
    if (p[1] && p[2]) {
      segs.push([p[1].x, p[1].y, p[2].x, p[2].y]);
      segs.push([p[2].x, p[2].y, p[2].x + 0.6 * (p[2].x - p[1].x), p[2].y + 0.6 * (p[2].y - p[1].y)]);
    }
  }
  return segs;
}

export function distanceTo(segs: [number, number, number, number][], x: number, y: number): number {
  let best = Infinity;
  for (const [ax, ay, bx, by] of segs) {
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const u = len2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(x - ax - u * dx, y - ay - u * dy));
  }
  return best;
}

export type WidthSkip = 'no landmarks' | 'turned' | 'hidden' | 'same width' | 'too far' | 'no room' | 'no hem' | 'redrawn';

export interface WidthPlan {
  rows: (SideRow & { to: number })[];
  movedCm: number;
}

const MIN_MOVE_CM = 0.3;

export function planWidth(
  measure: WidthMeasure | null,
  body: Body,
  w: number,
  h: number,
  cmPx: number | null,
  bodyCm: WidthBody,
  garment: WidthGarment,
  anchorChestCm: number,
): WidthPlan | { skipped: WidthSkip } {
  const t = torsoOf(body, w, h);
  if (!t || !cmPx || !measure) return { skipped: 'no landmarks' };
  const fr = frontal(body, w, h);
  if (fr === null || fr < MIN_FRONTAL) return { skipped: 'turned' };
  if (measure.rows.length < Math.max(1, MIN_ROWS_CM / cmPx)) return { skipped: 'hidden' };
  const anchor = { ...garment, chestCm: anchorChestCm };
  const moveCm = (y: number) => {
    const f = (y - t.sh.y) / (t.hp.y - t.sh.y);
    return (targetWidthCm(f, bodyCm, garment) - targetWidthCm(f, bodyCm, anchor)) / 2;
  };
  const out: (SideRow & { to: number })[] = [];
  for (const dir of [-1, 1] as const) {
    const side = measure.rows.filter((r) => r.dir === dir).sort((a, b) => a.y - b.y);
    out.push(...smoothSide(side, (y) => moveCm(y) / cmPx, cmPx, measure.bottom));
  }
  if (out.length === 0) return { skipped: 'hidden' };
  const moves = out.map((r) => moveCm(r.y)).sort((a, b) => a - b);
  const median = moves[Math.floor(moves.length / 2)];
  if (Math.abs(median) < MIN_MOVE_CM) return { skipped: 'same width' };
  if (Math.abs(median) > MAX_WIDTH_MOVE_CM) return { skipped: 'too far' };
  const shown = medianOf(out.map((r) => r.dir * (r.to - r.edge) * cmPx));
  if (Math.abs(shown) < MIN_MOVE_CM || Math.abs(shown) < Math.abs(median) / 2) return { skipped: 'no room' };
  return { rows: out, movedCm: Math.round(shown * 10) / 10 };
}

const medianOf = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

function smoothSide(side: SideRow[], movePx: (y: number) => number, cmPx: number, bottom: number): (SideRow & { to: number })[] {
  const bridge = BRIDGE_CM / cmPx;
  const keep = KEEP_GAP_CM / cmPx;
  const runs: SideRow[][] = [];
  for (const r of side) {
    const last = runs[runs.length - 1];
    if (last && r.y - last[last.length - 1].y <= bridge) last.push(r);
    else runs.push([r]);
  }
  const radius = Math.max(1, Math.round(SMOOTH_CM / cmPx / 2));
  const window = <T,>(list: T[], i: number) => list.slice(Math.max(0, i - radius), Math.min(list.length, i + radius + 1));
  const jump = JUMP_CM / cmPx;
  const out: (SideRow & { to: number })[] = [];
  for (const raw of runs) {
    const steady = raw.filter((r, i) => Math.abs(r.edge - medianOf(window(raw, i).map((q) => q.edge))) <= jump);
    const run = steady.filter((_, i) => {
      const [a, b] = [steady[Math.max(0, i - radius)], steady[Math.min(steady.length - 1, i + radius)]];
      return b.y === a.y || Math.abs(b.edge - a.edge) <= MAX_SLOPE * (b.y - a.y);
    });
    if (run.length < MIN_RUN_CM / cmPx) continue;
    const smooth = run.map((r, i) => ({ ...r, edge: medianOf(window(run, i).map((q) => q.edge)), gapEnd: medianOf(window(run, i).map((q) => q.gapEnd)) }));
    const rows = ownGaps(fillRows(smooth), raw);
    const bounds = rows.map((r) => {
      const gap = r.dir * (r.gapEnd - r.edge);
      return { lo: -Math.min(0.5 * Math.abs(r.edge - r.centre), MAX_STRETCH * gap), hi: Math.max(0, gap - keep) };
    });
    const clamped = rows.map((r, i) => {
      const near = window(bounds, i);
      return Math.min(Math.max(movePx(r.y), Math.max(...near.map((b) => b.lo))), Math.min(...near.map((b) => b.hi)));
    });
    const n = rows.length;
    const ramp = Math.max(1, Math.min(SMOOTH_CM / cmPx, n / 3));
    const atHem = bottom - rows[n - 1].y <= bridge;
    out.push(
      ...rows.map((r, i) => {
        const near = window(clamped, i);
        const d = near.reduce((a, b) => a + b, 0) / near.length;
        const fromTop = clamp01((r.y - rows[0].y) / ramp);
        const fromBottom = atHem ? 1 : clamp01((rows[n - 1].y - r.y) / ramp);
        return { ...r, to: r.edge + r.dir * d * fromTop * fromBottom };
      }),
    );
  }
  return out;
}

function ownGaps(rows: SideRow[], raw: SideRow[]): SideRow[] {
  const own = new Map(raw.map((r) => [r.y, r.gapEnd]));
  return rows.map((r) => {
    const g = own.get(r.y);
    if (g === undefined) return { ...r, gapEnd: r.edge };
    const end = r.dir > 0 ? Math.min(g, r.gapEnd) : Math.max(g, r.gapEnd);
    return { ...r, gapEnd: r.dir * (end - r.edge) > 0 ? end : r.edge };
  });
}

function fillRows(rows: SideRow[]): SideRow[] {
  const out: SideRow[] = [];
  rows.forEach((r, i) => {
    out.push(r);
    const next = rows[i + 1];
    if (!next) return;
    for (let y = r.y + 1; y < next.y; y += 1) {
      const u = (y - r.y) / (next.y - r.y);
      const mix = (a: number, b: number) => a + u * (b - a);
      out.push({ y, dir: r.dir, centre: mix(r.centre, next.centre), edge: mix(r.edge, next.edge), gapEnd: mix(r.gapEnd, next.gapEnd) });
    }
  });
  return out;
}

export function lockWidth(data: Uint8ClampedArray, W: number, H: number, plan: WidthPlan, k: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(data);
  const bySide = new Map<string, SideRow & { to: number }>();
  for (const r of plan.rows) bySide.set(`${r.dir}|${r.y}`, r);
  for (let Y = 0; Y < H; Y += 1) {
    const yf = Y * k;
    for (const dir of [-1, 1] as const) {
      const a = bySide.get(`${dir}|${Math.floor(yf)}`);
      const b = bySide.get(`${dir}|${Math.ceil(yf)}`) ?? a;
      if (!a || !b) continue;
      const u = yf - Math.floor(yf);
      const lerp = (p: number, q: number) => (p * (1 - u) + q * u) / k;
      const C = lerp(a.centre, b.centre);
      const E = lerp(a.edge, b.edge);
      const G = (dir > 0 ? Math.min(a.gapEnd, b.gapEnd) : Math.max(a.gapEnd, b.gapEnd)) / k;
      const T = dir > 0 ? Math.min(lerp(a.to, b.to), G) : Math.max(lerp(a.to, b.to), G);
      if (Math.abs(T - E) < 0.25 || dir * (G - E) <= 0) continue;
      const lo = Math.max(0, Math.ceil(Math.min(C, G)));
      const hi = Math.min(W - 1, Math.floor(Math.max(C, G)));
      for (let x = lo; x <= hi; x += 1) {
        const inner = dir * (T - x) >= 0;
        const src = inner ? C + ((x - C) * (E - C)) / (T - C || 1) : E + ((x - T) * (G - E)) / (G - T || 1);
        const x0 = Math.min(W - 1, Math.max(0, Math.floor(src)));
        const x1 = Math.min(W - 1, x0 + 1);
        const tx = src - Math.floor(src);
        const o = (Y * W + x) * 4;
        const p0 = (Y * W + x0) * 4;
        const p1 = (Y * W + x1) * 4;
        for (let c = 0; c < 3; c += 1) out[o + c] = Math.round(data[p0 + c] * (1 - tx) + data[p1 + c] * tx);
      }
    }
  }
  return out;
}
