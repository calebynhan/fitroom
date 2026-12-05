import { describe, expect, it } from 'vitest';
import { BLACK, BRUSH_Y, runWidth, SCENE_W, SHADOW, standingScene, TEE, type Scene } from '../eval/widthScene';
import { applyTopLock, cmPerPx, measureHem, TAU } from './hemLock';
import { bodyBreadthCm, GAP0_CM, KAPPA_W, lockWidth, measureWidth, planWidth, targetWidthCm, type SideRow, type WidthPlan } from './widthLock';

// The body estimate for 178 cm / 72 kg (api/_lib/fit/profile.ts estimate) and the Crew Neck T's garment chests.
const BODY = { chestCm: 96.7, waistCm: 82.3, hipsCm: 94.4 };
const CHEST = { XS: 100, S: 106, M: 112, L: 120, XL: 128 } as const;
const REGULAR = 4;
const tee = (size: keyof typeof CHEST) => ({ chestCm: CHEST[size], taperCm: REGULAR });

function plan(scene: Scene, size: keyof typeof CHEST, anchor: keyof typeof CHEST = 'M') {
  const cm = cmPerPx(scene.body, scene.w, scene.h, scene.statureCm)!;
  const measure = measureWidth(scene.before, scene.after, scene.w, scene.h, scene.body, cm);
  return { cm, measure, plan: planWidth(measure, scene.body, scene.w, scene.h, cm, BODY, tee(size), CHEST[anchor]) };
}

const moved = (p: WidthPlan | { skipped: string }): WidthPlan => {
  if ('skipped' in p) throw new Error(`expected a move, got ${p.skipped}`);
  return p;
};

describe('width model', () => {
  it('keeps KAPPA_W at its calibrated value', () => {
    // docs/accuracy-research.md W1: UNIQLO catalogue photos with the body's width from ANSUR II give 0.90 (95% 0.77-1.21),
    // inside the physics' bounds (2/pi: slack evenly all round; 1: all at the sides). research/accuracy/width/fit_kappa.py.
    expect(KAPPA_W).toBe(0.9);
    expect(KAPPA_W).toBeGreaterThanOrEqual(2 / Math.PI);
    expect(KAPPA_W).toBeLessThanOrEqual(1);
  });

  it('shows KAPPA_W / 2 of each extra cm round as width, from the chest down', () => {
    for (const t of [0.24, 0.5, 0.8, 1.1]) {
      const step = targetWidthCm(t, BODY, tee('L')) - targetWidthCm(t, BODY, tee('M'));
      expect(step).toBeCloseTo((KAPPA_W * (CHEST.L - CHEST.M)) / 2, 6);
    }
  });

  it('gets wider with every size, at every height on the body', () => {
    for (let t = 0.2; t <= 1.3; t += 0.05) {
      const widths = (Object.keys(CHEST) as (keyof typeof CHEST)[]).map((s) => targetWidthCm(t, BODY, tee(s)));
      for (let i = 1; i < widths.length; i += 1) expect(widths[i]).toBeGreaterThanOrEqual(widths[i - 1]);
    }
  });

  it('is never narrower than the body under it, nor wider than the garment laid flat', () => {
    for (let t = 0.2; t <= 1.3; t += 0.05) {
      for (const chestCm of [80, 96, 112, 140, 170]) {
        for (const taperCm of [0, 4, 8]) {
          const w = targetWidthCm(t, BODY, { chestCm, taperCm });
          expect(w).toBeLessThanOrEqual(chestCm / 2 + 1e-9);
          if ((chestCm - taperCm) / 2 >= bodyBreadthCm(t, BODY) + 2 * GAP0_CM) expect(w).toBeGreaterThanOrEqual(bodyBreadthCm(t, BODY) + 2 * GAP0_CM - 1e-9);
        }
      }
    }
  });
});

describe('width lock', () => {
  it('finds the sides where background shows between them and the arms', () => {
    const scene = standingScene();
    const { measure } = plan(scene, 'L');
    expect(measure).not.toBeNull();
    const left = measure!.rows.filter((r) => r.dir === -1);
    const right = measure!.rows.filter((r) => r.dir === 1);
    expect(left.length).toBeGreaterThan(40);
    expect(right.length).toBeGreaterThan(40);
    for (const r of left) expect(Math.abs(r.edge - TEE.x0)).toBeLessThanOrEqual(1);
    for (const r of right) expect(Math.abs(r.edge - (TEE.x1 - 1))).toBeLessThanOrEqual(1);
  });

  it('moves both sides out by the size step for a size up, in for a size down', () => {
    const scene = standingScene();
    for (const [size, sign] of [
      ['L', 1],
      ['S', -1],
    ] as const) {
      const { cm, plan: p } = plan(scene, size);
      const want = (targetWidthCm(0.6, BODY, tee(size)) - targetWidthCm(0.6, BODY, tee('M'))) / 2;
      const lock = moved(p);
      expect(Math.sign(lock.movedCm)).toBe(sign);
      expect(Math.abs(lock.movedCm - want)).toBeLessThanOrEqual(0.3);
      const out = lockWidth(scene.after, scene.w, scene.h, lock, 1);
      // the full run through the centre, mid-torso: 2 x the move (cm) more or less
      const gainPx = runWidth(out, 200) - runWidth(scene.after, 200);
      expect(Math.abs(gainPx * cm - 2 * want)).toBeLessThanOrEqual(2 * cm + 0.2);
    }
  });

  it('leaves the arms, the hands, the head and the background past the arms alone', () => {
    const scene = standingScene();
    const out = lockWidth(scene.after, scene.w, scene.h, moved(plan(scene, 'XL').plan), 1);
    for (let y = 0; y < scene.h; y += 1) {
      for (let x = 0; x < SCENE_W; x += 1) {
        const i = (y * SCENE_W + x) * 4;
        const isTeeOrGap = x >= TEE.x0 - 16 && x < TEE.x1 + 16 && y >= 110 && y < TEE.y1;
        const skin = scene.after[i] > 205 && scene.after[i + 2] < 140;
        if (!isTeeOrGap || skin) expect([out[i], out[i + 1], out[i + 2]]).toEqual([scene.after[i], scene.after[i + 1], scene.after[i + 2]]);
      }
    }
  });

  it("never reaches past a row's own background, where the side is hidden for a row inside a run", () => {
    // review, 2026-12-04: the hidden row was interpolated from its neighbours, gap end and all, so the remap ran over
    // what closed it (here a dark fold; in a photo, the arm brushing the body)
    const scene = standingScene({ brush: true });
    const lock = moved(plan(scene, 'XL').plan);
    const out = lockWidth(scene.after, scene.w, scene.h, lock, 1);
    for (let x = TEE.x1; x < TEE.x1 + 16; x += 1) {
      const i = (BRUSH_Y * SCENE_W + x) * 4;
      expect([out[i], out[i + 1], out[i + 2]]).toEqual([...SHADOW]);
    }
    // the side still moves above and below it, easing to nothing at it
    const at = (y: number) => lock.rows.find((r) => r.dir === 1 && r.y === y)!;
    expect(at(BRUSH_Y).to).toBeCloseTo(at(BRUSH_Y).edge, 6);
    expect(at(BRUSH_Y - 10).to - at(BRUSH_Y - 10).edge).toBeGreaterThan(2);
    expect(at(BRUSH_Y + 10).to - at(BRUSH_Y + 10).edge).toBeGreaterThan(2);
  });

  it("says when the background beside the sides can't take the move", () => {
    // sides with 1.8 cm of wall before the arms all the way down: 1.5 cm can move out, XL wants 3.6
    const scene = standingScene();
    const cm = cmPerPx(scene.body, scene.w, scene.h, scene.statureCm)!;
    const rows: SideRow[] = [];
    for (let y = 140; y < TEE.y1; y += 1) {
      rows.push({ y, dir: -1, centre: 100, edge: TEE.x0, gapEnd: TEE.x0 - 1.8 / cm });
      rows.push({ y, dir: 1, centre: 100, edge: TEE.x1 - 1, gapEnd: TEE.x1 - 1 + 1.8 / cm });
    }
    const measure = { rows, colour: [...BLACK], bottom: TEE.y1 - 1 };
    const at = (size: keyof typeof CHEST) => planWidth(measure, scene.body, scene.w, scene.h, cm, BODY, tee(size), CHEST.M);
    expect(at('XL')).toEqual({ skipped: 'no room' });
    expect(moved(at('L')).movedCm).toBeCloseTo(1.5, 1);
  });

  it('leaves a photo of the chart size as drawn, and says so', () => {
    expect(plan(standingScene(), 'M').plan).toEqual({ skipped: 'same width' });
  });

  it('moves nothing where the arms hang against the body', () => {
    expect(plan(standingScene({ armsIn: true }), 'L').plan).toEqual({ skipped: 'hidden' });
  });

  it('moves nothing in a photo taken from the side', () => {
    expect(plan(standingScene({ turned: true }), 'L').plan).toEqual({ skipped: 'turned' });
  });

  it("doesn't take a crease in the tee's own hue for background", () => {
    // a dark strip between the right side and the arm: the right side can't be seen, the left one can
    const { measure } = plan(standingScene({ crease: true }), 'L');
    expect(measure!.rows.filter((r) => r.dir === 1)).toHaveLength(0);
    expect(measure!.rows.filter((r) => r.dir === -1).length).toBeGreaterThan(40);
  });

  it("doesn't take a tucked tee's slanted edge for a side", () => {
    // arms against the body above, only the cut corners against background: nothing that is a side
    expect(plan(standingScene({ armsIn: true, corners: true }), 'L').plan).toEqual({ skipped: 'hidden' });
  });

  it('stops above the hem when told to (the trousers lie below it)', () => {
    const scene = standingScene();
    const cm = cmPerPx(scene.body, scene.w, scene.h, scene.statureCm)!;
    const measure = measureWidth(scene.before, scene.after, scene.w, scene.h, scene.body, cm, 200);
    expect(Math.max(...measure!.rows.map((r) => r.y))).toBeLessThanOrEqual(200);
  });

  it('moves the hem across the garment as wide as the sides left it', () => {
    const scene = standingScene();
    const cm = cmPerPx(scene.body, scene.w, scene.h, scene.statureCm)!;
    const lock = moved(plan(scene, 'XL').plan);
    const hem = measureHem(scene.before, scene.after, scene.w, scene.h, scene.body)!;
    const target = hem.row + 4 / cm; // the size's hem 4 cm lower
    const { data } = applyTopLock(scene.after, scene.w, scene.h, scene.body, hem, target, 1, cm, undefined, lock);
    // the new strip under the old hem is the full, widened tee: as wide as the tee just above the old hem
    const row = Math.round(hem.row + 2 / cm);
    expect(Math.abs(runWidth(data, row, BLACK) - runWidth(data, hem.row - 4, BLACK))).toBeLessThanOrEqual(2);
    expect(runWidth(data, row, BLACK)).toBeGreaterThan(runWidth(scene.after, hem.row - 4, BLACK));
  });

  it('works out its scale from the same landmarks as the hem lock', () => {
    const scene = standingScene();
    expect(cmPerPx(scene.body, scene.w, scene.h, scene.statureCm)).toBeCloseTo((TAU * 178) / 100, 6);
  });
});
