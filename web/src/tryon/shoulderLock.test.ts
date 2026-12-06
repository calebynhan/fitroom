import { describe, expect, it } from 'vitest';
import type { Body } from '../photos/body';
import { isSkin } from './composite';
import { cmPerPx } from './hemLock';
import { measureShoulders, planShoulders, shoulderMoveCm } from './shoulderLock';
import { lockWidth, type WidthPlan } from './widthLock';

const W = 200;
const H = 400;
const WALL = [205, 205, 210] as const;
const BLACK = [30, 30, 40] as const;
const SKIN = [214, 160, 128] as const;
const SLEEVE_END = 150;
const SLEEVE_HALF = 12;
const ARM_HALF = 6;

function bodyOf(opts: { turned?: boolean } = {}): Body {
  const pts: Body = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, v: 0.9 }));
  const set = (i: number, x: number, y: number) => (pts[i] = { x: x / W, y: y / H, v: 0.9 });
  const half = opts.turned ? 10 : 34;
  set(11, 100 + half, 100);
  set(12, 100 - half, 100);
  set(13, 100 + half - 1, 165);
  set(14, 100 - half + 1, 165);
  set(15, 100 + half - 2, 230);
  set(16, 100 - half + 2, 230);
  set(23, 114, 200);
  set(24, 86, 200);
  return pts;
}

function armX(body: Body, side: 1 | -1, y: number): number {
  const [s, e] = side === 1 ? [body[11], body[13]] : [body[12], body[14]];
  const t = (y - s.y * H) / (e.y * H - s.y * H);
  return (s.x + t * (e.x - s.x)) * W;
}

interface SceneOpts {
  turned?: boolean;
  skinBeside?: boolean;
  frameCut?: boolean;
}

function scene(opts: SceneOpts = {}) {
  const body = bodyOf(opts);
  const px = new Uint8ClampedArray(W * H * 4);
  const put = (x: number, y: number, c: readonly number[]) => px.set([c[0], c[1], c[2], 255], (y * W + x) * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) put(x, y, WALL);
  for (let y = 90; y < 260; y += 1) for (let x = 70; x < 130; x += 1) put(x, y, BLACK);
  for (let y = 96; y < H; y += 1) {
    for (const side of [1, -1] as const) {
      if (y > 230) continue;
      const cx = armX(body, side, y);
      const half = y < SLEEVE_END ? SLEEVE_HALF : ARM_HALF;
      for (let x = Math.round(cx - half); x <= Math.round(cx + half); x += 1) if (x >= 0 && x < W) put(x, y, y < SLEEVE_END ? BLACK : SKIN);
    }
  }
  if (opts.skinBeside) for (let y = 96; y < SLEEVE_END; y += 1) for (let x = Math.round(armX(body, 1, y)) + SLEEVE_HALF + 1; x < W; x += 1) put(x, y, SKIN);
  if (!opts.frameCut) return { body, px, w: W };
  const cw = Math.round(armX(body, 1, 120)) + SLEEVE_HALF - 4;
  const cut = new Uint8ClampedArray(cw * H * 4);
  for (let y = 0; y < H; y += 1) cut.set(px.subarray(y * W * 4, (y * W + cw) * 4), y * cw * 4);
  const scaled: Body = body.map((p) => ({ ...p, x: (p.x * W) / cw }));
  return { body: scaled, px: cut, w: cw };
}

const planned = (p: WidthPlan | { skipped: string }): WidthPlan => {
  if ('skipped' in p) throw new Error(`expected a move, got ${p.skipped}`);
  return p;
};

function outerEdge(px: Uint8ClampedArray, w: number, y: number, dir: 1 | -1): number {
  let edge = dir === 1 ? 0 : w - 1;
  for (let x = 0; x < w; x += 1) {
    const i = (y * w + x) * 4;
    if (px[i] < 100) {
      if (dir === 1) edge = x;
      else if (edge === w - 1) edge = x;
    }
  }
  return edge;
}

describe('shoulder move', () => {
  it('is half the chart difference in shoulder width, per side', () => {
    expect(shoulderMoveCm(48, 46.5)).toBeCloseTo(0.75, 6);
    expect(shoulderMoveCm(46.5, 48)).toBeCloseTo(-0.75, 6);
    expect(shoulderMoveCm(undefined, 48)).toBeNull();
  });
});

describe('shoulder lock', () => {
  it('reads both sleeves standing against the wall, from the shoulder to the sleeve end', () => {
    const { body, px, w } = scene();
    const sides = measureShoulders(px, w, H, body, cmPerPx(body, w, H, 178)!, [...BLACK])!;
    for (const s of sides) {
      expect(s.framed).toBe(0);
      expect(s.reachesEnd).toBe(true);
      expect(s.rows.length).toBeGreaterThan(40);
    }
  });

  it('moves each sleeve edge out by the move for a size up, and never touches skin', () => {
    const { body, px, w } = scene();
    const cm = cmPerPx(body, w, H, 178)!;
    const plan = planned(planShoulders(px, w, H, body, cm, [...BLACK], 2));
    expect(plan.movedCm).toBe(2);
    const out = lockWidth(px, w, H, plan, 1);
    for (const y of [125, 135, 145]) {
      expect(outerEdge(out, w, y, 1) - outerEdge(px, w, y, 1)).toBeGreaterThanOrEqual(Math.floor(2 / cm) - 1);
      expect(outerEdge(px, w, y, -1) - outerEdge(out, w, y, -1)).toBeGreaterThanOrEqual(Math.floor(2 / cm) - 1);
    }
    let moved = 0;
    for (let i = 0; i < w * H; i += 1) {
      const k = i * 4;
      const changed = Math.max(Math.abs(out[k] - px[k]), Math.abs(out[k + 1] - px[k + 1]), Math.abs(out[k + 2] - px[k + 2])) > 24;
      if (changed) moved += 1;
      if (changed) expect(isSkin(px[k], px[k + 1], px[k + 2]) || isSkin(out[k], out[k + 1], out[k + 2])).toBe(false);
    }
    expect(moved).toBeGreaterThan(50);
  });

  it('moves the edges in for a size down', () => {
    const { body, px, w } = scene();
    const cm = cmPerPx(body, w, H, 178)!;
    const out = lockWidth(px, w, H, planned(planShoulders(px, w, H, body, cm, [...BLACK], -1.5)), 1);
    expect(outerEdge(out, w, 135, 1)).toBeLessThan(outerEdge(px, w, 135, 1));
  });

  it('calls the chart size the same width only once it has read the sleeves', () => {
    const { body, px, w } = scene();
    const cm = cmPerPx(body, w, H, 178)!;
    expect(planShoulders(px, w, H, body, cm, [...BLACK], 0)).toEqual({ skipped: 'same width' });
    const beside = scene({ skinBeside: true });
    expect(planShoulders(beside.px, beside.w, H, beside.body, cm, [...BLACK], 0)).toEqual({ skipped: 'hidden' });
  });

  it('leaves a sleeve with skin right beside it as drawn', () => {
    const { body, px, w } = scene({ skinBeside: true });
    expect(planShoulders(px, w, H, body, cmPerPx(body, w, H, 178), [...BLACK], 2)).toEqual({ skipped: 'hidden' });
  });

  it('moves only the sleeve in frame when the photo cuts the other', () => {
    const { body, px, w } = scene({ frameCut: true });
    const cm = cmPerPx(body, w, H, 178)!;
    const plan = planned(planShoulders(px, w, H, body, cm, [...BLACK], 2));
    expect(plan.rows.every((r) => r.dir === -1)).toBe(true);
  });

  it('leaves turned bodies, unknown garments and moves past a few sizes alone', () => {
    const turned = scene({ turned: true });
    expect(planShoulders(turned.px, W, H, turned.body, 0.5, [...BLACK], 2)).toEqual({ skipped: 'turned' });
    const { body, px, w } = scene();
    expect(planShoulders(px, w, H, body, null, [...BLACK], 2)).toEqual({ skipped: 'no landmarks' });
    expect(planShoulders(px, w, H, body, 0.5, null, 2)).toEqual({ skipped: 'no landmarks' });
    expect(planShoulders(px, w, H, body, 0.5, [...BLACK], 3)).toEqual({ skipped: 'too far' });
  });
});
