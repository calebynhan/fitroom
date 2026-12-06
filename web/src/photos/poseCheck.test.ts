import { describe, expect, it } from 'vitest';
import type { Body } from './body';
import { MAX_POSE_TIPS, POSE_TIP_TEXT, poseTips, type PosePerson } from './poseCheck';

// MediaPipe Pose Landmarker lite on verify's two fixtures (e2e/fixtures, 832 x 1248), read in Chromium 2026-12-06.
const W = 832;
const H = 1248;
type Row = [number, number, number];
const body = (rows: Row[]): Body => rows.map(([x, y, v]) => ({ x, y, v }));
// person-standing.png: front-on, standing, arms hanging a finger from the body (the width lock reads `hidden` on it)
const STANDING: Row[] = [
  [0.4973, 0.1747, 1], [0.5117, 0.1579, 1], [0.5201, 0.1577, 1], [0.5271, 0.1576, 1], [0.4791, 0.1594, 1], [0.4681, 0.1601, 1],
  [0.4586, 0.1611, 1], [0.5368, 0.1643, 1], [0.4506, 0.1672, 1], [0.516, 0.1911, 1], [0.4803, 0.1919, 1], [0.6207, 0.2781, 1],
  [0.3793, 0.2844, 1], [0.6461, 0.4095, 0.98], [0.3469, 0.4137, 0.97], [0.6488, 0.5258, 0.97], [0.3386, 0.524, 0.96],
  [0.6522, 0.5609, 0.94], [0.332, 0.5579, 0.94], [0.6333, 0.559, 0.95], [0.3482, 0.5571, 0.94], [0.6316, 0.5499, 0.94],
  [0.354, 0.5481, 0.93], [0.5624, 0.5285, 1], [0.4327, 0.532, 1], [0.5517, 0.7136, 0.99], [0.4222, 0.7108, 0.99],
  [0.5393, 0.8739, 0.99], [0.4403, 0.8713, 0.99], [0.5263, 0.8909, 0.79], [0.4491, 0.8917, 0.81], [0.5655, 0.9317, 0.98],
  [0.3957, 0.9321, 0.98],
];
// person.png: sat on a ledge, one hand on the thigh in front of the hip, the boots cut off by the frame
const SEATED: Row[] = [
  [0.5576, 0.1574, 1], [0.5733, 0.1318, 1], [0.59, 0.1292, 1], [0.6054, 0.1267, 1], [0.5353, 0.1387, 1], [0.5259, 0.1414, 1],
  [0.5176, 0.144, 1], [0.6339, 0.1346, 1], [0.5176, 0.1598, 1], [0.5969, 0.1776, 1], [0.5533, 0.1861, 1], [0.7978, 0.2709, 1],
  [0.5031, 0.3015, 1], [0.8978, 0.4343, 1], [0.4146, 0.4483, 0.93], [0.7598, 0.5552, 0.98], [0.2254, 0.51, 0.89],
  [0.7228, 0.5823, 0.96], [0.1615, 0.5396, 0.86], [0.7011, 0.5662, 0.96], [0.1692, 0.5375, 0.87], [0.7022, 0.5573, 0.96],
  [0.1951, 0.5252, 0.88], [0.7034, 0.5813, 1], [0.5589, 0.5553, 1], [0.4872, 0.701, 0.98], [0.1981, 0.5535, 0.93],
  [0.4224, 0.9457, 0.94], [0.2323, 0.849, 0.88], [0.4346, 0.9703, 0.89], [0.2677, 0.8889, 0.84], [0.3071, 1.0393, 0.9],
  [0.0814, 0.9692, 0.83],
];
// verify's shopper: 178 cm, 72 kg, the rest estimated (body/profile.ts estimate)
const PERSON: PosePerson = { heightCm: 178, chestCm: 96.6, waistCm: 82.9, hipsCm: 96.3 };

/** The standing photo with both arms swung out about the shoulders so the wrists end `cm` further from the body. */
function armsOut(cm: number): Body {
  const b = body(STANDING);
  const pxPerCm = (0.5303 - 0.2813) * H / (0.304 * 178);
  for (const [s, e, wr, sign] of [
    [11, 13, 15, 1],
    [12, 14, 16, -1],
  ] as const) {
    const reach = b[wr].y - b[s].y;
    for (const j of [e, wr, wr + 2, wr + 4, wr + 6]) b[j] = { ...b[j], x: b[j].x + (sign * cm * pxPerCm * ((b[j].y - b[s].y) / reach)) / W };
  }
  return b;
}

describe('poseTips', () => {
  it('standing with the arms against the body: the sides are hidden', () => {
    expect(poseTips(body(STANDING), W, H, PERSON)).toEqual(['arms']);
  });

  it("arms a hand's width out: nothing to say", () => {
    expect(poseTips(armsOut(10), W, H, PERSON)).toEqual([]);
    // the fixture's real gap is ~1.7 cm at the waist; 3 cm more gives a side room to move, 1 cm more doesn't
    expect(poseTips(armsOut(3), W, H, PERSON)).toEqual([]);
    expect(poseTips(armsOut(1), W, H, PERSON)).toEqual(['arms']);
  });

  it('a broader body needs the arms further out', () => {
    expect(poseTips(armsOut(5), W, H, PERSON)).toEqual([]);
    expect(poseTips(armsOut(5), W, H, { heightCm: 178, chestCm: 118, waistCm: 112, hipsCm: 116 })).toEqual(['arms']);
  });

  it('sitting says only that', () => {
    expect(poseTips(body(SEATED), W, H, PERSON)).toEqual(['seated']);
  });

  it('turned side-on says only that', () => {
    const b = body(STANDING);
    b[11] = { ...b[11], x: 0.52 };
    b[12] = { ...b[12], x: 0.48 };
    expect(poseTips(b, W, H, PERSON)).toEqual(['turned']);
  });

  it('hands in front of the hem', () => {
    const b = armsOut(10);
    b[15] = { ...b[15], x: 0.53, y: 0.53 };
    b[16] = { ...b[16], x: 0.47, y: 0.53 };
    expect(poseTips(b, W, H, PERSON)).toContain('hands');
  });

  it('a raised hand is not in front of the hem, and leaves that side open', () => {
    const b = body(STANDING);
    b[13] = { ...b[13], x: 0.72, y: 0.2 };
    b[15] = { ...b[15], x: 0.7, y: 0.08 };
    expect(poseTips(b, W, H, PERSON)).toEqual([]);
  });

  it('feet cut off by the frame', () => {
    const b = armsOut(10);
    for (const i of [29, 30, 31, 32]) b[i] = { ...b[i], y: 1.03 };
    expect(poseTips(b, W, H, PERSON)).toEqual(['feet']);
    const hidden = armsOut(10);
    hidden[27] = { ...hidden[27], v: 0.2 };
    expect(poseTips(hidden, W, H, PERSON)).toEqual(['feet']);
  });

  it('no landmarks, or no clear torso: no tips', () => {
    expect(poseTips(null, W, H, PERSON)).toEqual([]);
    const b = body(STANDING);
    b[23] = { ...b[23], v: 0.1 };
    expect(poseTips(b, W, H, PERSON)).toEqual([]);
  });

  it(`never more than ${MAX_POSE_TIPS} tips, each with its sentence`, () => {
    const b = body(STANDING);
    b[15] = { ...b[15], x: 0.53, y: 0.53 };
    for (const i of [29, 30, 31, 32]) b[i] = { ...b[i], y: 1.03 };
    const tips = poseTips(b, W, H, PERSON);
    expect(tips).toHaveLength(MAX_POSE_TIPS);
    for (const tip of tips) expect(POSE_TIP_TEXT[tip]).toMatch(/\.$/);
  });
});
