// Baseline comparison and the table for `npm run eval` (evals/run.mjs). A metric definition:
//   { id, group, label, kind: 'gate' | 'capability' | 'info', better: 'lower' | 'higher', must?, tolerance?, digits?,
//     format?: 'percent', target? }
// gate: worse than its baseline (beyond `tolerance`) fails the run; capability: compared and shown with its target, never
// fails; info: shown, not compared. `must`: the only value that may become the baseline (0 for a count of failures).

const STATUS_TEXT = { same: 'same', better: 'better', worse: 'WORSE', new: 'new (no baseline)', missing: 'NOT MEASURED', info: 'info, not compared' };

/** The value at the precision it is stored and compared at. */
export function rounded(def, value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const f = 10 ** (def.digits ?? (def.format === 'percent' ? 4 : 0));
  return Math.round(value * f) / f;
}

function statusOf(def, value, base) {
  if (def.kind === 'info') return 'info';
  if (value === null) return base === null || base === undefined ? 'same' : 'missing';
  if (base === null || base === undefined) return 'new';
  const tol = def.tolerance ?? 0;
  const delta = def.better === 'lower' ? value - base : base - value; // > 0 = worse
  if (delta > tol + 1e-9) return 'worse';
  if (delta < -tol - 1e-9) return 'better';
  return 'same';
}

const meets = (def, value) => (value === null ? false : def.better === 'lower' ? value <= def.target : value >= def.target);

/**
 * Every definition with its value now (`values[id]`) and in the baseline: { rows, failed }. Fails when a gate is worse
 * than its baseline or could no longer be measured; capabilities and info rows never fail.
 */
export function compareMetrics(defs, values, baseline) {
  const rows = defs.map((def) => {
    const value = rounded(def, values[def.id]);
    const base = baseline[def.id] === undefined ? undefined : rounded(def, baseline[def.id]);
    const status = statusOf(def, value, base);
    return { ...def, value, base, status, ...(def.kind === 'capability' ? { meetsTarget: meets(def, value) } : {}) };
  });
  const failed = rows.some((r) => r.kind === 'gate' && (r.status === 'worse' || r.status === 'missing'));
  return { rows, failed };
}

/**
 * Why these values can't become the baseline: a gate that wasn't measured, one that isn't its `must` value, or one worse
 * than the baseline it would replace, unless its id is in `accept` (a change meant to move it, named one by one).
 */
export function baselineProblems(defs, values, baseline = {}, accept = []) {
  const { rows } = compareMetrics(defs, values, baseline);
  return rows.flatMap((r) => {
    const name = `${r.label} (${r.id})`;
    if (r.kind === 'gate' && r.value === null) return [`${name} was not measured`];
    if (r.must !== undefined && r.value !== r.must) return [`${name} is ${r.value}: it must be ${r.must} before it becomes the baseline`];
    if (r.kind === 'gate' && r.status === 'worse' && !accept.includes(r.id)) return [`${name} is worse (${r.base} -> ${r.value}): pass --accept-worse ${r.id} if that is meant`];
    return [];
  });
}

function show(def, v) {
  if (v === null || v === undefined) return '–';
  if (def.format === 'percent') return `${(v * 100).toFixed(1)}%`;
  return def.digits ? v.toFixed(def.digits) : String(v);
}

function change(def, value, base) {
  if (value === null || base === null || base === undefined) return '';
  const d = value - base;
  if (def.format === 'percent') return `${d >= 0 ? '+' : ''}${(d * 100).toFixed(1)} pt`;
  if (Math.abs(d) < 1e-9) return '0';
  return `${d > 0 ? '+' : ''}${def.digits ? d.toFixed(def.digits) : d}`;
}

function verdict(row) {
  const text = STATUS_TEXT[row.status];
  if (row.kind !== 'capability') return text;
  const target = `target ${row.better === 'lower' ? '≤' : '≥'} ${show(row, row.target)}`;
  return `${text} · ${target}, ${row.meetsTarget ? 'met' : 'not met (allowed)'}`;
}

/** The comparison as a plain-text table, grouped as the definitions are. */
export function formatTable(rows) {
  const lines = rows.map((r) => [`  ${r.label}`, show(r, r.base), show(r, r.value), change(r, r.value, r.base), verdict(r)]);
  const head = ['Metric', 'Baseline', 'Now', 'Change', 'Status'];
  const widths = head.map((h, i) => Math.max(h.length, ...lines.map((l) => l[i].length)));
  const fmt = (cells) => cells.map((c, i) => (i === cells.length - 1 ? c : c.padEnd(widths[i]))).join('  ').trimEnd();
  const out = [fmt(head), widths.map((w) => '─'.repeat(w)).join('  ')];
  let group = null;
  rows.forEach((r, i) => {
    if (r.group !== group) {
      group = r.group;
      out.push('', group);
    }
    out.push(fmt(lines[i]));
  });
  return out.join('\n');
}

/**
 * Counts from a vitest JSON report: { files, passed, failed, skipped }. A test file that failed with no failing test
 * in it (it didn't load: a missing module, a syntax error) counts as one failure; vitest's own totals leave it out. So
 * does a run that failed outside every file (an unhandled error after the tests): one more, when no file is picked out.
 */
export function summarizeVitest(json, pick) {
  const files = (json.testResults ?? []).filter((f) => !pick || pick(f.name));
  const count = (f, status) => (f.assertionResults ?? []).filter((a) => a.status === status).length;
  const sum = files.reduce(
    (sum, f) => ({
      files: sum.files + 1,
      passed: sum.passed + count(f, 'passed'),
      failed: sum.failed + Math.max(count(f, 'failed'), f.status === 'failed' ? 1 : 0),
      skipped: sum.skipped + count(f, 'skipped') + count(f, 'pending') + count(f, 'todo'),
    }),
    { files: 0, passed: 0, failed: 0, skipped: 0 },
  );
  return !pick && json.success === false && sum.failed === 0 ? { ...sum, failed: 1 } : sum;
}
