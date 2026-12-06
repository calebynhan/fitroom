import type { Body } from '../photos/body';
import { cmPerPx } from '../tryon/hemLock';
import { lockWidth, measureWidth, planWidth } from '../tryon/widthLock';
import { chestWidthCm, roomier, type Roomier } from './roomier';

export const SCENE_W = 200;
export const SCENE_H = 400;
export const SCENE_STATURE_CM = 178;

export type Rgb = readonly [number, number, number];
export const WALL: Rgb = [205, 205, 210];
export const WHITE: Rgb = [236, 236, 232];
export const BLACK: Rgb = [30, 30, 40];
export const SKIN: Rgb = [214, 160, 128];
export const SHADOW: Rgb = [5, 5, 7];

export const TEE = { x0: 70, x1: 130, y0: 90, y1: 260 } as const;
export const BRUSH_Y = 180;
export const ARM_HALF = 6;

export interface SceneOptions {
  armsIn?: boolean;
  crease?: boolean;
  turned?: boolean;
  corners?: boolean;
  brush?: boolean;
}

export interface Scene {
  before: Uint8ClampedArray;
  after: Uint8ClampedArray;
  w: number;
  h: number;
  body: Body;
  statureCm: number;
}

export function sceneBody(opts: SceneOptions = {}): Body {
  const pts: Body = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, v: 0.9 }));
  const set = (i: number, x: number, y: number) => (pts[i] = { x: x / SCENE_W, y: y / SCENE_H, v: 0.9 });
  const half = opts.turned ? 10 : 34;
  const out = opts.armsIn ? 3 : 22;
  set(11, 100 + half, 100);
  set(12, 100 - half, 100);
  set(13, 130 + out, 165);
  set(14, 70 - out, 165);
  set(15, 130 + out + 3, 230);
  set(16, 70 - out - 3, 230);
  set(23, 114, 200);
  set(24, 86, 200);
  return pts;
}

function fill(rgb: Rgb): Uint8ClampedArray {
  const a = new Uint8ClampedArray(SCENE_W * SCENE_H * 4);
  for (let i = 0; i < SCENE_W * SCENE_H; i += 1) a.set([...rgb, 255], i * 4);
  return a;
}

function paint(a: Uint8ClampedArray, inside: (x: number, y: number) => boolean, rgb: Rgb): void {
  for (let y = 0; y < SCENE_H; y += 1) for (let x = 0; x < SCENE_W; x += 1) if (inside(x, y)) a.set([...rgb, 255], (y * SCENE_W + x) * 4);
}

function nearSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const [dx, dy] = [bx - ax, by - ay];
  const u = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - u * dx, py - ay - u * dy);
}

function inArm(body: Body, x: number, y: number): boolean {
  const p = (i: number) => [body[i].x * SCENE_W, body[i].y * SCENE_H] as const;
  for (const [s, e, wr] of [
    [11, 13, 15],
    [12, 14, 16],
  ]) {
    const [sx, sy] = p(s);
    const [ex, ey] = p(e);
    const [wx, wy] = p(wr);
    const hand: [number, number] = [wx + 0.6 * (wx - ex), wy + 0.6 * (wy - ey)];
    if (y < 120) continue;
    if (Math.min(nearSegment(x, y, sx, sy, ex, ey), nearSegment(x, y, ex, ey, wx, wy), nearSegment(x, y, wx, wy, ...hand)) <= ARM_HALF) return true;
  }
  return false;
}

function inTee(x: number, y: number, corners: boolean, inset = 0): boolean {
  if (y < TEE.y0 || y >= TEE.y1 - inset || x < TEE.x0 + inset || x >= TEE.x1 - inset) return false;
  if (!corners || y < 240) return true;
  const cut = 2 * (y - 240);
  return x >= TEE.x0 + cut && x < TEE.x1 - cut;
}

export function standingScene(opts: SceneOptions = {}): Scene {
  const body = sceneBody(opts);
  const before = fill(WALL);
  const after = fill(WALL);
  paint(before, (x, y) => inTee(x, y, Boolean(opts.corners), 2), WHITE);
  paint(after, (x, y) => inTee(x, y, Boolean(opts.corners)), BLACK);
  if (opts.crease) paint(after, (x, y) => y >= 115 && y < TEE.y1 && x >= TEE.x1 && x < TEE.x1 + 8, SHADOW);
  if (opts.brush) paint(after, (x, y) => y === BRUSH_Y && x >= TEE.x1 && x < SCENE_W / 2 + 60, SHADOW);
  for (const img of [before, after]) paint(img, (x, y) => inArm(body, x, y), SKIN);
  return { before, after, w: SCENE_W, h: SCENE_H, body, statureCm: SCENE_STATURE_CM };
}

export function runWidth(px: Uint8ClampedArray, y: number, rgb: Rgb = BLACK): number {
  const is = (x: number) => {
    const i = (y * SCENE_W + x) * 4;
    return Math.hypot(px[i] - rgb[0], px[i + 1] - rgb[1], px[i + 2] - rgb[2]) < 40;
  };
  if (!is(100)) return 0;
  let [a, b] = [100, 100];
  while (a > 0 && is(a - 1)) a -= 1;
  while (b < SCENE_W - 1 && is(b + 1)) b += 1;
  return b - a + 1;
}

export interface DrawnWidthEval {
  roomier: Roomier;
  sideErrorCm: number;
  strayPixels: number;
  movedCm: { up: number | null; down: number | null };
}

const EVAL_BODY = { chestCm: 96.7, waistCm: 82.3, hipsCm: 94.4 };
const EVAL_CHEST = { S: 106, M: 112, L: 120 } as const;

function sideAt(px: Uint8ClampedArray, y: number, dir: -1 | 1): number | null {
  if (runWidth(px, y) === 0) return null;
  let x = 100;
  const is = (q: number) => {
    const i = (y * SCENE_W + q) * 4;
    return Math.hypot(px[i] - BLACK[0], px[i + 1] - BLACK[1], px[i + 2] - BLACK[2]) < 60;
  };
  while (x + dir >= 0 && x + dir < SCENE_W && is(x + dir)) x += dir;
  return x;
}

export function drawnWidthEval(): DrawnWidthEval {
  const scene = standingScene();
  const { before, after, w, h, body, statureCm } = scene;
  const cm = cmPerPx(body, w, h, statureCm)!;
  const measure = measureWidth(before, after, w, h, body, cm);
  const lockAt = (size: keyof typeof EVAL_CHEST) => {
    const plan = planWidth(measure, body, w, h, cm, EVAL_BODY, { chestCm: EVAL_CHEST[size], taperCm: 4 }, EVAL_CHEST.M);
    return 'skipped' in plan ? { plan: null, px: after } : { plan, px: lockWidth(after, w, h, plan, 1) };
  };
  const [pick, up, down] = [lockAt('M'), lockAt('L'), lockAt('S')];
  const errors: number[] = [];
  let stray = 0;
  for (const { plan, px } of [up, down]) {
    for (const r of plan?.rows ?? []) {
      if (Math.abs(r.to - r.edge) < 0.5) continue;
      const side = sideAt(px, r.y, r.dir);
      if (side !== null) errors.push(Math.abs(side + 0.5 * r.dir - (r.to + 0.5 * r.dir)) * cm);
    }
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        const band = x >= TEE.x0 - 20 && x < TEE.x1 + 20 && y >= 110 && y < TEE.y1;
        const skin = after[i] === SKIN[0] && after[i + 1] === SKIN[1] && after[i + 2] === SKIN[2];
        if ((!band || skin) && (px[i] !== after[i] || px[i + 1] !== after[i + 1] || px[i + 2] !== after[i + 2])) stray += 1;
      }
    }
  }
  const width = (px: Uint8ClampedArray) => chestWidthCm(before, px, w, h, body, statureCm);
  const [wPick, wUp] = [width(pick.px), width(up.px)];
  return {
    roomier: roomier(wPick ?? 0, wUp ?? 0, EVAL_CHEST.M, EVAL_CHEST.L),
    sideErrorCm: errors.length ? errors.reduce((a, b) => a + b, 0) / errors.length : NaN,
    strayPixels: stray,
    movedCm: { up: up.plan?.movedCm ?? null, down: down.plan?.movedCm ?? null },
  };
}
