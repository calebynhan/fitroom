// A pose check on the shopper's own front photo, before any GPU time is spent (docs/accuracy-research.md P1). The hem,
// sleeve and width locks set a size in the photo only in a pose they can read: facing the camera, standing, hands
// off the hem, and background showing between the arms and the body (tryon/hemLock.ts, sleeveLock.ts, widthLock.ts).
// Their skips are only known after the try-on; the same conditions can be read from the body's landmarks as soon as
// the photo is added, with the body's own breadth from the shopper's measurements. Tips, never a refusal: the try-on
// works in any pose, it just can't show the size.
import { TAU } from '../tryon/hemLock';
import { frontal, MIN_FRONTAL } from '../tryon/sleeveLock';
import { armX, bodyBreadthCm, type WidthBody } from '../tryon/widthLock';
import type { Body } from './body';

/** What the pose hides, most limiting first. */
export type PoseTip = 'turned' | 'seated' | 'hands' | 'arms' | 'feet';

export const POSE_TIP_TEXT: Record<PoseTip, string> = {
  turned: "Face the camera straight on: turned, the photo can't show a size's length or width.",
  seated: "Stand up for this photo: sitting, it can't show where a size's hem ends or how wide it is.",
  hands: 'Keep your hands at your sides, not in front of you or in pockets: they cover the hem, so its length stays as drawn.',
  arms: "Hold your arms a hand's width away from your body: against your sides they hide how wide a size is.",
  feet: "Fit your feet in the frame: without them the photo can't show how long the trousers are.",
};

/** At most this many tips under the photo. */
export const MAX_POSE_TIPS = 2;

const VISIBLE = 0.5;
/** Half an arm's thickness (cm), sleeve included: the landmark line runs down its middle. */
const ARM_HALF_CM = 4.5;
/**
 * Background needed between the body and the arm (cm) for a side to count as open: the width lock's 1.5 cm, a top's
 * own slack beside the body (~1.5 cm a side) and a centimetre for what the landmarks can't tell.
 */
const OPEN_GAP_CM = 4;
/** Height of open side needed (cm, both sides together): the width lock's 4 cm with a margin. */
const MIN_OPEN_CM = 6;
/** Hips to knees over the torso's length, as the photo shows them: ~0.75 standing, under 0.5 sitting facing the camera. */
const MIN_THIGH_DROP = 0.55;
/** A foot landmark below this share of the photo's height is cut off (the model still places it, past the edge). */
const FEET_CUT = 0.99;
/** The sides are judged from under the arms to the hips (0 = shoulders, 1 = hips on the landmark axis). */
const SIDE_ROWS = { from: 0.3, to: 1, step: 0.02 } as const;

export interface PosePerson extends WidthBody {
  heightCm: number;
}

/**
 * What this pose keeps the photo from showing, most limiting first; [] when nothing is in the way or the landmarks
 * can't tell. `person`: the shopper's height and chest, waist and hips (typed or estimated).
 */
export function poseTips(body: Body | null, w: number, h: number, person: PosePerson): PoseTip[] {
  if (!body || body.length < 33 || [11, 12, 23, 24].some((i) => body[i].v < VISIBLE)) return [];
  const sh = { x: ((body[11].x + body[12].x) / 2) * w, y: ((body[11].y + body[12].y) / 2) * h };
  const hp = { x: ((body[23].x + body[24].x) / 2) * w, y: ((body[23].y + body[24].y) / 2) * h };
  const len = Math.hypot(hp.x - sh.x, hp.y - sh.y);
  if (len <= 10 || hp.y <= sh.y) return [];
  const fr = frontal(body, w, h);
  // turned or sitting, nothing else about the pose can be judged (and nothing else is worth fixing first)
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

  // a hand in front of the body between the waist and just under the hips covers the hem
  const handInFront = [15, 16].some((i) => {
    const y = body[i].y * h;
    if (body[i].v < VISIBLE || y < sh.y + 0.4 * len || y > hp.y + 0.3 * len) return false;
    const row = at(y);
    return Math.abs(body[i].x * w - row.cx) * cmPx < row.half;
  });
  if (handInFront) tips.push('hands');

  // the sides: per row, what is left between the body's edge and the arm's
  let openCm = 0;
  let judged = 0;
  for (const dir of [-1, 1] as const) {
    // MediaPipe's left arm (11, 13, 15) is on the image's right
    if ((dir === 1 ? [11, 13, 15] : [12, 14, 16]).some((i) => body[i].v < VISIBLE)) continue;
    judged += 1;
    for (let f = SIDE_ROWS.from; f <= SIDE_ROWS.to + 1e-9; f += SIDE_ROWS.step) {
      const y = sh.y + f * (hp.y - sh.y);
      const arm = armX(body, w, h, dir, y);
      const row = at(y);
      // no arm at this row (raised, or ending above it): the side is open
      const gap = arm === null ? Infinity : dir * (arm - row.cx) * cmPx - row.half - ARM_HALF_CM;
      if (gap >= OPEN_GAP_CM) openCm += SIDE_ROWS.step * len * cmPx;
    }
  }
  if (judged > 0 && openCm < MIN_OPEN_CM) tips.push('arms');

  const feet = [29, 30, 31, 32].map((i) => body[i]);
  if ([27, 28].some((i) => body[i].v < VISIBLE) || feet.some((p) => p.y > FEET_CUT)) tips.push('feet');
  return tips.slice(0, MAX_POSE_TIPS);
}
