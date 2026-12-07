export interface Line {
  fin: string[];
  failed: string[];
  cur: string | null;
  line: string[];
  stopped: boolean;
  last: string | null;
  first: string | null;
}

export type CardState = 'done' | 'cur' | 'queued' | 'notTried' | 'failed';
export type LinePhase = 'running' | 'stopped' | 'done';

export const MAX_PIECES = 12;

export function startLine(keys: string[]): Line {
  const line = [...new Set(keys)];
  const cur = line.shift() ?? null;
  return { fin: [], failed: [], cur, line, stopped: false, last: null, first: cur };
}

export function addToLine(r: Line, key: string): Line {
  if (r.cur === key || r.line.includes(key) || r.fin.includes(key)) return r;
  if (!r.cur && !r.stopped) return { ...r, cur: key };
  return { ...r, line: [...r.line, key] };
}

export function removeFromLine(r: Line, key: string): Line {
  const keep = (k: string) => k !== key;
  const line = r.line.filter(keep);
  const removingCur = r.cur === key;
  const cur = removingCur ? (r.stopped ? null : (line.shift() ?? null)) : r.cur;
  return { ...r, fin: r.fin.filter(keep), failed: r.failed.filter(keep), line, cur, last: r.last === key ? null : r.last };
}

export function nextInLine(r: Line, key: string): Line {
  if (!r.line.includes(key)) return r;
  return { ...r, line: [key, ...r.line.filter((k) => k !== key)] };
}

export function stopLine(r: Line): Line {
  if (r.stopped) return r;
  return { ...r, line: r.cur ? [r.cur, ...r.line] : r.line, cur: null, stopped: true };
}

export function resumeLine(r: Line): Line {
  if (!r.stopped) return r;
  const line = [...r.line];
  return { ...r, cur: line.shift() ?? null, line, stopped: false };
}

export function retryInLine(r: Line, key: string): Line {
  if (!r.failed.includes(key)) return r;
  const base = { ...r, fin: r.fin.filter((k) => k !== key), failed: r.failed.filter((k) => k !== key) };
  if (r.cur || r.stopped) return { ...base, line: [key, ...base.line] };
  return { ...base, cur: key };
}

export function finishInLine(r: Line, key: string, ok: boolean): Line {
  if (r.cur !== key) return r;
  const line = [...r.line];
  return {
    ...r,
    fin: [...r.fin.filter((k) => k !== key), key],
    failed: ok ? r.failed.filter((k) => k !== key) : [...r.failed.filter((k) => k !== key), key],
    cur: line.shift() ?? null,
    line,
    last: key,
  };
}

export function lineKeys(r: Line): string[] {
  return [...new Set([...r.fin, ...(r.cur ? [r.cur] : []), ...r.line])];
}

export function phaseOf(r: Line): LinePhase {
  if (r.cur) return 'running';
  if (r.stopped && r.line.length > 0) return 'stopped';
  return 'done';
}

export function cardState(r: Line, key: string): CardState | null {
  if (r.failed.includes(key)) return 'failed';
  if (r.fin.includes(key)) return 'done';
  if (r.cur === key) return 'cur';
  if (r.line.includes(key)) return r.stopped ? 'notTried' : 'queued';
  return null;
}

export function doneKeys(r: Line | null): string[] {
  return r ? r.fin.filter((k) => !r.failed.includes(k)) : [];
}

export const LOOK_JOIN = '+';

export function lookKey(top: string, bottom: string): string {
  return `${top}${LOOK_JOIN}${bottom}`;
}

export function partsOf(key: string): string[] {
  return key.split(LOOK_JOIN);
}

export function isLook(key: string): boolean {
  return key.includes(LOOK_JOIN);
}

export function hasKey(r: Line, key: string): boolean {
  return r.cur === key || r.line.includes(key) || r.fin.includes(key);
}

export function firstInLine(r: Line, key: string): Line {
  if (hasKey(r, key)) return r;
  if (r.cur || r.stopped) return { ...r, line: [key, ...r.line] };
  return { ...r, cur: key };
}
