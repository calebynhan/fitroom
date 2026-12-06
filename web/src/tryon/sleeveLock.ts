import type { Body } from '../photos/body';
import { followFabric } from './hemLock';

export const KAPPA = 0.129;
export const SHORT_SLEEVE_CM = 65;
export const MAX_SLEEVE_MOVE_CM = 6;
export const MAX_ARM_ANGLE_DEG = 30;
export const MIN_FRONTAL = 0.55;
export const MAX_SIDE_GAP_CM = 3;
const VISIBLE = 0.5;

export type Side = 'left' | 'right';
const JOINTS: Record<Side, [number, number, number]> = { left: [11, 13, 15], right: [12, 14, 16] };
const STRAIGHT_DEG = 20;

export interface Arm {
  sx: number;
  sy: number;
  ux: number;
  uy: number;
  len: number;
  reach: number;
}

export function armOf(body: Body, w: number, h: number, side: Side): Arm | null {
  const [i0, i1, i2] = JOINTS[side];
  if (body.length < 33 || body[i0].v < VISIBLE || body[i1].v < VISIBLE) return null;
  const dx = (body[i1].x - body[i0].x) * w;
  const dy = (body[i1].y - body[i0].y) * h;
  const len = Math.hypot(dx, dy);
  if (!(len > 8)) return null;
  const fx = (body[i2].x - body[i1].x) * w;
  const fy = (body[i2].y - body[i1].y) * h;
  const fore = Math.hypot(fx, fy);
  const straight = body[i2].v >= VISIBLE && fore > 8 && (dx * fx + dy * fy) / (len * fore) >= Math.cos((STRAIGHT_DEG * Math.PI) / 180);
  return { sx: body[i0].x * w, sy: body[i0].y * h, ux: dx / len, uy: dy / len, len, reach: straight ? 1.3 * len : len };
}

export function frontal(body: Body, w: number, h: number): number | null {
  if (body.length < 33 || [11, 12, 23, 24].some((i) => body[i].v < VISIBLE)) return null;
  const torso = Math.hypot(((body[23].x + body[24].x - body[11].x - body[12].x) * w) / 2, ((body[23].y + body[24].y - body[11].y - body[12].y) * h) / 2);
  return torso > 10 ? Math.hypot((body[11].x - body[12].x) * w, (body[11].y - body[12].y) * h) / torso : null;
}

export function predictSleeveEnd(statureCm: number, sleeveCm: number, cmPx: number): number {
  return (sleeveCm - KAPPA * statureCm) / cmPx;
}

export interface SleeveMeasure {
  end: number;
  edge: number;
  outer: number;
  inner: number;
  outerSign: 1 | -1;
}

export interface SleeveFabric {
  px: Uint8ClampedArray;
  changed: Uint8Array;
}

export function measureSleeve(
  garment: (x: number, y: number) => boolean,
  w: number,
  h: number,
  arm: Arm,
  cmPx: number,
  centreX: number,
  fabric?: SleeveFabric,
): SleeveMeasure | null {
  const inside = (x: number, y: number) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    return xi >= 0 && yi >= 0 && xi < w && yi < h && garment(xi, yi);
  };
  const nx = -arm.uy;
  const ny = arm.ux;
  const ends: number[] = [];
  for (const offCm of [-1.5, 0, 1.5]) {
    const off = offCm / cmPx;
    let last = -1;
    let run = 0;
    for (let t = 0; t <= 1.05 * arm.len; t += 1) {
      run = inside(arm.sx + t * arm.ux + off * nx, arm.sy + t * arm.uy + off * ny) ? run + 1 : 0;
      if (run >= 2) last = t;
    }
    if (last > 0) ends.push(last);
  }
  if (ends.length < 2) return null;
  ends.sort((a, b) => a - b);
  const end = ends[Math.floor(ends.length / 2)];
  const outerSign = nx * (arm.sx - centreX) >= 0 ? 1 : -1;
  const edge = sleeveEdge(inside, w, h, arm, end, outerSign, cmPx, fabric);
  const outer = Math.min(10 / cmPx, Math.max(5 / cmPx, edge + 1.5 / cmPx));
  return { end, edge, outer, inner: 9 / cmPx, outerSign };
}

function sleeveEdge(inside: (x: number, y: number) => boolean, w: number, h: number, arm: Arm, end: number, outerSign: 1 | -1, cmPx: number, fabric?: SleeveFabric): number {
  const nx = -arm.uy * outerSign;
  const ny = arm.ux * outerSign;
  const max = 10 / cmPx;
  const bridge = Math.max(2, Math.round(0.5 / cmPx));
  let edge = 0;
  for (let t = Math.max(0, end - 3 / cmPx); t <= Math.max(0, end - 0.5 / cmPx); t += 1) {
    let last = 0;
    let colour: number[] | null = null;
    for (let k = 1; k <= max && k - last <= bridge; k += 1) {
      const x = Math.round(arm.sx + t * arm.ux + k * nx);
      const y = Math.round(arm.sy + t * arm.uy + k * ny);
      if (x < 0 || y < 0 || x >= w || y >= h) break;
      const i = y * w + x;
      if (inside(x, y)) {
        last = k;
        colour = fabric ? Array.from(fabric.px.subarray(i * 4, i * 4 + 3)) : null;
      } else if (colour && k === last + 1 && fabric!.changed[i] && followFabric(fabric!.px, i * 4, colour)) last = k;
      else colour = null;
    }
    edge = Math.max(edge, last);
  }
  return edge;
}

export type SleeveSkip = 'no landmarks' | 'turned' | 'arm raised' | 'no sleeve' | 'hands' | 'too far';

export function sleeveSkip(body: Body, w: number, h: number, side: Side, measure: SleeveMeasure | null, target: number, cmPx: number): SleeveSkip | null {
  const arm = armOf(body, w, h, side);
  const facing = frontal(body, w, h);
  if (!arm || facing === null) return 'no landmarks';
  if (facing < MIN_FRONTAL) return 'turned';
  if ((Math.atan2(Math.abs(arm.ux), arm.uy) * 180) / Math.PI > MAX_ARM_ANGLE_DEG) return 'arm raised';
  if (!measure || measure.end < 0.15 * arm.len || measure.end > 0.95 * arm.len) return 'no sleeve';
  if (Math.abs(target - measure.end) * cmPx > MAX_SLEEVE_MOVE_CM || target < 0.15 * arm.len || target > 0.95 * arm.len || target > arm.reach - 3 / cmPx) return 'too far';
  for (const i of [15, 16]) {
    if (body[i].v < VISIBLE) continue;
    const px = body[i].x * w - arm.sx;
    const py = body[i].y * h - arm.sy;
    const along = px * arm.ux + py * arm.uy;
    const across = Math.abs(-px * arm.uy + py * arm.ux);
    if (along > -0.1 * arm.len && along < arm.len && across < Math.max(measure.outer, measure.inner)) return 'hands';
  }
  return null;
}

export function lockSleeve(data: Uint8ClampedArray, w: number, h: number, arm: Arm, measure: SleeveMeasure, to: number, scale = 1): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(data);
  const from = measure.end * scale;
  const target = to * scale;
  const outer = measure.outer * scale;
  const inner = measure.inner * scale;
  const fadeFrom = Math.min(outer - 1, measure.edge * scale + 0.3 * (outer - measure.edge * scale));
  const fade = (n: number, limit: number, outside: boolean) =>
    Math.min(1, outside ? (limit - Math.abs(n)) / Math.max(1, limit - fadeFrom) : (limit - Math.abs(n)) / Math.max(2, 0.3 * limit));
  const top = 0.3 * Math.min(from, target);
  const below = Math.min(arm.reach, Math.max(from, target) + Math.max(3 * Math.abs(target - from), 0.15 * arm.len));
  if (!(below > Math.max(from, target) + 1) || !(target > top + 1)) return out;
  const nx = -arm.uy;
  const ny = arm.ux;
  const reach = Math.max(outer, inner);
  const corners = [top, below].flatMap((t) => [-reach, reach].map((n) => [arm.sx + t * arm.ux + n * nx, arm.sy + t * arm.uy + n * ny]));
  const x0 = Math.max(0, Math.floor(Math.min(...corners.map((c) => c[0]))));
  const x1 = Math.min(w - 1, Math.ceil(Math.max(...corners.map((c) => c[0]))));
  const y0 = Math.max(0, Math.floor(Math.min(...corners.map((c) => c[1]))));
  const y1 = Math.min(h - 1, Math.ceil(Math.max(...corners.map((c) => c[1]))));
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const px = x - arm.sx;
      const py = y - arm.sy;
      const t = px * arm.ux + py * arm.uy;
      const n = px * nx + py * ny;
      const outside = n * measure.outerSign >= 0;
      const limit = outside ? outer : inner;
      if (t <= top || t >= below || Math.abs(n) >= limit) continue;
      const src = t <= target ? top + ((t - top) * (from - top)) / (target - top) : from + ((t - target) * (below - from)) / (below - target);
      const fx = arm.sx + src * arm.ux + n * nx;
      const fy = arm.sy + src * arm.uy + n * ny;
      const xa = Math.min(w - 1, Math.max(0, Math.floor(fx)));
      const ya = Math.min(h - 1, Math.max(0, Math.floor(fy)));
      const xb = Math.min(w - 1, xa + 1);
      const yb = Math.min(h - 1, ya + 1);
      const tx = Math.min(1, Math.max(0, fx - xa));
      const ty = Math.min(1, Math.max(0, fy - ya));
      const weight = fade(n, limit, outside);
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        const a = data[(ya * w + xa) * 4 + c] * (1 - tx) + data[(ya * w + xb) * 4 + c] * tx;
        const b = data[(yb * w + xa) * 4 + c] * (1 - tx) + data[(yb * w + xb) * 4 + c] * tx;
        out[o + c] = Math.round(data[o + c] * (1 - weight) + (a * (1 - ty) + b * ty) * weight);
      }
    }
  }
  return out;
}
