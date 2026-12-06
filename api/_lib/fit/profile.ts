import type { BodySpec } from '../look';

export type Units = 'metric' | 'imperial';
export const OPTIONAL = ['chestCm', 'waistCm', 'hipsCm', 'inseamCm'] as const;
export type OptionalKey = (typeof OPTIONAL)[number];
export const REFERENCE = ['refTopChestFlatCm', 'refTopLengthCm', 'refBottomHipsFlatCm', 'refBottomInseamCm'] as const;
export type ReferenceKey = (typeof REFERENCE)[number];
export type MeasureKey = 'heightCm' | 'weightKg' | OptionalKey | ReferenceKey;

export const SIZINGS = ['men', 'women'] as const;
export type Sizing = (typeof SIZINGS)[number];

export const FIT_PREFS = ['close', 'regular', 'relaxed'] as const;
export type FitPref = (typeof FIT_PREFS)[number];

export interface Profile {
  units: Units;
  sizing: Sizing;
  heightCm: number | null;
  weightKg: number | null;
  chestCm: number | null;
  waistCm: number | null;
  hipsCm: number | null;
  inseamCm: number | null;
  fitTop: FitPref;
  fitBottom: FitPref;
  refTopChestFlatCm: number | null;
  refTopLengthCm: number | null;
  refBottomHipsFlatCm: number | null;
  refBottomInseamCm: number | null;
}

export const EMPTY_PROFILE: Profile = {
  units: 'imperial',
  sizing: 'men',
  heightCm: null,
  weightKg: null,
  chestCm: null,
  waistCm: null,
  hipsCm: null,
  inseamCm: null,
  fitTop: 'regular',
  fitBottom: 'regular',
  refTopChestFlatCm: null,
  refTopLengthCm: null,
  refBottomHipsFlatCm: null,
  refBottomInseamCm: null,
};

export const LIMITS: Record<MeasureKey, [number, number]> = {
  heightCm: [140, 215],
  weightKg: [40, 180],
  chestCm: [70, 150],
  waistCm: [55, 150],
  hipsCm: [70, 150],
  inseamCm: [60, 100],
  refTopChestFlatCm: [35, 90],
  refTopLengthCm: [45, 100],
  refBottomHipsFlatCm: [35, 85],
  refBottomInseamCm: [40, 100],
};

type Regression = { intercept: number; heightCm: number; weightKg: number };

const ESTIMATE: Record<Sizing, Record<OptionalKey, Regression>> = {
  men: {
    chestCm: { intercept: 103.6434, heightCm: -0.29094, weightKg: 0.62349 },
    waistCm: { intercept: 102.4906, heightCm: -0.43577, weightKg: 0.79624 },
    hipsCm: { intercept: 80.8411, heightCm: -0.14014, weightKg: 0.53462 },
    inseamCm: { intercept: -20.9573, heightCm: 0.61999, weightKg: -0.03898 },
  },
  women: {
    chestCm: { intercept: 99.0341, heightCm: -0.32916, weightKg: 0.72692 },
    waistCm: { intercept: 101.4124, heightCm: -0.47172, weightKg: 0.90758 },
    hipsCm: { intercept: 84.6892, heightCm: -0.17841, weightKg: 0.68609 },
    inseamCm: { intercept: -20.5279, heightCm: 0.61992, weightKg: -0.03237 },
  },
};

export const ESTIMATE_SD: Record<Sizing, Record<'chestCm' | 'waistCm', number>> = {
  men: { chestCm: 3.2, waistCm: 4.4 },
  women: { chestCm: 4.3, waistCm: 4.9 },
};

const clamp = (v: number, [min, max]: [number, number]) => Math.min(max, Math.max(min, v));
const round1 = (v: number) => Math.round(v * 10) / 10;

export function inRange(key: MeasureKey, value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value >= LIMITS[key][0] && value <= LIMITS[key][1];
}

export function estimate(heightCm: number, weightKg: number, sizing: Sizing = 'men'): Record<OptionalKey, number> {
  const out = {} as Record<OptionalKey, number>;
  for (const key of OPTIONAL) {
    const e = ESTIMATE[sizing][key];
    out[key] = round1(clamp(e.intercept + heightCm * e.heightCm + weightKg * e.weightKg, LIMITS[key]));
  }
  return out;
}

export type SizingBody = BodySpec & { measured?: Partial<Record<OptionalKey, boolean>>; sizing?: Sizing };

export function sizingBody(p: Profile): SizingBody | null {
  const body = completeBody(p);
  if (!body) return null;
  const measured = Object.fromEntries(OPTIONAL.map((k) => [k, inRange(k, p[k])])) as Record<OptionalKey, boolean>;
  return { ...body, measured, sizing: sizingOf(p) };
}

export interface SlotPrefs {
  pref: FitPref;
  chestCm?: number;
  lengthCm?: number;
  hipsCm?: number;
  inseamCm?: number;
}

export type FitPrefs = Record<'top' | 'bottom', SlotPrefs>;

export function fitPrefs(p: Profile): FitPrefs {
  const ref = (k: ReferenceKey, factor = 1) => (inRange(k, p[k]) ? round1(p[k] * factor) : undefined);
  const top: SlotPrefs = { pref: p.fitTop };
  const bottom: SlotPrefs = { pref: p.fitBottom };
  const chest = ref('refTopChestFlatCm', 2);
  const length = ref('refTopLengthCm');
  const hips = ref('refBottomHipsFlatCm', 2);
  const inseam = ref('refBottomInseamCm');
  if (chest !== undefined) top.chestCm = chest;
  if (length !== undefined) top.lengthCm = length;
  if (hips !== undefined) bottom.hipsCm = hips;
  if (inseam !== undefined) bottom.inseamCm = inseam;
  return { top, bottom };
}

export function sizingOf(p: Pick<Profile, 'sizing'>): Sizing {
  return p.sizing === 'women' ? 'women' : 'men';
}

export function completeBody(p: Profile): BodySpec | null {
  if (!inRange('heightCm', p.heightCm) || !inRange('weightKg', p.weightKg)) return null;
  const est = estimate(p.heightCm, p.weightKg, sizingOf(p));
  const pick = (k: OptionalKey) => (inRange(k, p[k]) ? round1(p[k]) : est[k]);
  return {
    heightCm: round1(p.heightCm),
    weightKg: round1(p.weightKg),
    chestCm: pick('chestCm'),
    waistCm: pick('waistCm'),
    hipsCm: pick('hipsCm'),
    inseamCm: pick('inseamCm'),
  };
}

export const CM_PER_IN = 2.54;
export const KG_PER_LB = 0.45359237;

export function toDisplay(key: MeasureKey, metric: number, units: Units): number {
  if (units === 'metric') return Math.round(metric * 10) / 10;
  return key === 'weightKg' ? Math.round(metric / KG_PER_LB) : Math.round((metric / CM_PER_IN) * 2) / 2;
}

export function displayRange(key: MeasureKey, units: Units): [number, number] {
  const [min, max] = LIMITS[key];
  if (units === 'metric') return [min, max];
  if (key === 'weightKg') return [Math.ceil(min / KG_PER_LB), Math.floor(max / KG_PER_LB)];
  return [Math.ceil((min / CM_PER_IN) * 2) / 2, Math.floor((max / CM_PER_IN) * 2) / 2];
}

export function heightRangeFeet(): [{ ft: number; in: number }, { ft: number; in: number }] {
  const [min, max] = LIMITS.heightCm;
  const lo = Math.ceil(min / CM_PER_IN);
  const hi = Math.floor(max / CM_PER_IN);
  return [
    { ft: Math.floor(lo / 12), in: lo % 12 },
    { ft: Math.floor(hi / 12), in: hi % 12 },
  ];
}

export function fromDisplay(key: MeasureKey, shown: number, units: Units): number {
  if (units === 'metric') return shown;
  return round1(key === 'weightKg' ? shown * KG_PER_LB : shown * CM_PER_IN);
}

export function unitLabel(key: MeasureKey, units: Units): string {
  if (key === 'weightKg') return units === 'metric' ? 'kg' : 'lb';
  return units === 'metric' ? 'cm' : 'in';
}

export function toFeetInches(cm: number): { ft: number; in: number } {
  const total = Math.round(cm / CM_PER_IN);
  return { ft: Math.floor(total / 12), in: total % 12 };
}

export function fromFeetInches(ft: number, inches: number): number {
  return round1((ft * 12 + inches) * CM_PER_IN);
}

const STORAGE_KEY = 'fitroom.profile.v1';

export function parseProfile(data: unknown): Profile {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const num = (k: MeasureKey) => (typeof d[k] === 'number' && inRange(k, d[k] as number) ? (d[k] as number) : null);
  const pref = (v: unknown): FitPref => ((FIT_PREFS as readonly unknown[]).includes(v) ? (v as FitPref) : 'regular');
  return {
    units: d.units === 'metric' ? 'metric' : 'imperial',
    sizing: d.sizing === 'women' ? 'women' : 'men',
    heightCm: num('heightCm'),
    weightKg: num('weightKg'),
    chestCm: num('chestCm'),
    waistCm: num('waistCm'),
    hipsCm: num('hipsCm'),
    inseamCm: num('inseamCm'),
    fitTop: pref(d.fitTop),
    fitBottom: pref(d.fitBottom),
    refTopChestFlatCm: num('refTopChestFlatCm'),
    refTopLengthCm: num('refTopLengthCm'),
    refBottomHipsFlatCm: num('refBottomHipsFlatCm'),
    refBottomInseamCm: num('refBottomInseamCm'),
  };
}

export function loadProfile(storage: Pick<Storage, 'getItem'> | null = safeStorage()): Profile {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    return raw ? parseProfile(JSON.parse(raw)) : { ...EMPTY_PROFILE };
  } catch {
    return { ...EMPTY_PROFILE };
  }
}

export function saveProfile(p: Profile, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(p));
  } catch {
  }
}

export function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
