export const PIECE_S = 23;
export const START_S = 45;

export function roughly(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return s < 60 ? `${s} s` : `${Math.round(s / 60)} min`;
}

export function rackTime(pieces: number): string {
  return roughly(pieces * PIECE_S);
}

export function secondsLeft(elapsedMs: number, expectedS = PIECE_S): number {
  return Math.max(1, Math.ceil(expectedS - elapsedMs / 1000));
}

export function lineLeft(curElapsedMs: number | null, waiting: number): number {
  const cur = curElapsedMs === null ? 0 : Math.max(0, PIECE_S - curElapsedMs / 1000);
  return cur + waiting * PIECE_S;
}
