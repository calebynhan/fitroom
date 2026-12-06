import { TAU } from '../tryon/hemLock';
import { frontal, MIN_FRONTAL } from '../tryon/sleeveLock';
import { armX, bodyBreadthCm, type WidthBody } from '../tryon/widthLock';
import type { Body } from './body';

export type PoseTip = 'turned' | 'seated' | 'hands' | 'arms' | 'feet';

export const POSE_TIP_TEXT: Record<PoseTip, string> = {
  turned: "Face the camera straight on: turned, the photo can't show a size's length or width.",
  seated: "Stand up for this photo: sitting, it can't show where a size's hem ends or how wide it is.",
  hands: 'Keep your hands at your sides, not in front of you or in pockets: they cover the hem, so its length stays as drawn.',
  arms: "Hold your arms a hand's width away from your body: against your sides they hide how wide a size is.",
  feet: "Fit your feet in the frame: without them the photo can't show how long the trousers are.",
};

export const MAX_POSE_TIPS = 2;

const VISIBLE = 0.5;
const ARM_HALF_CM = 4.5;
const OPEN_GAP_CM = 4;
const MIN_OPEN_CM = 6;
const MIN_THIGH_DROP = 0.55;
const FEET_CUT = 0.99;
const SIDE_ROWS = { from: 0.3, to: 1, step: 0.02 } as const;

export interface PosePerson extends WidthBody {
  heightCm: number;
}

export function poseTips(body: Body | null, w: number, h: number, person: PosePerson): PoseTip[] {
  if (!body || body.length < 33 || [11, 12, 23, 24].some((i) => body[i].v < VISIBLE)) return [];
  const sh = { x: ((body[11].x + body[12].x) / 2) * w, y: ((body[11].y + body[12].y) / 2) * h };
  const hp = { x: ((body[23].x + body[24].x) / 2) * w, y: ((body[23].y + body[24].y) / 2) * h };
  const len = Math.hypot(hp.x - sh.x, hp.y - sh.y);
  if (len <= 10 || hp.y <= sh.y) return [];
  const fr = frontal(body, w, h);
  if (fr !== null && fr < MIN_FRONTAL) return ['turned'];
  const knees = [
    [23, 25],
    [24, 26],
  ].filter(([, k]) => body[k].v >= VISIBLE);
  if (knees.length > 0 && Math.max(...knees.map(([hip, k]) => (body[k].y - body[hip].y) * h)) < MIN_THIGH_DROP * len) return ['seated'];

  const cmPx = (TAU * person.heightCm) / len;
  const at = (y: number) => {
    const f = (y - sh.y) / (hp.y - sh.y);
    return { f, cx: sh.x + f * (hp.x - sh.x), half: bodyBreadthCm(f, person) / 2 };
  };
  const tips: PoseTip[] = [];

  const handInFront = [15, 16].some((i) => {
    const y = body[i].y * h;
    if (body[i].v < VISIBLE || y < sh.y + 0.4 * len || y > hp.y + 0.3 * len) return false;
    const row = at(y);
    return Math.abs(body[i].x * w - row.cx) * cmPx < row.half;
  });
  if (handInFront) tips.push('hands');

  let openCm = 0;
  let judged = 0;
  for (const dir of [-1, 1] as const) {
    if ((dir === 1 ? [11, 13, 15] : [12, 14, 16]).some((i) => body[i].v < VISIBLE)) continue;
    judged += 1;
    for (let f = SIDE_ROWS.from; f <= SIDE_ROWS.to + 1e-9; f += SIDE_ROWS.step) {
      const y = sh.y + f * (hp.y - sh.y);
      const arm = armX(body, w, h, dir, y);
      const row = at(y);
      const gap = arm === null ? Infinity : dir * (arm - row.cx) * cmPx - row.half - ARM_HALF_CM;
      if (gap >= OPEN_GAP_CM) openCm += SIDE_ROWS.step * len * cmPx;
    }
  }
  if (judged > 0 && openCm < MIN_OPEN_CM) tips.push('arms');

  const feet = [29, 30, 31, 32].map((i) => body[i]);
  if ([27, 28].some((i) => body[i].v < VISIBLE) || feet.some((p) => p.y > FEET_CUT)) tips.push('feet');
  return tips.slice(0, MAX_POSE_TIPS);
}
