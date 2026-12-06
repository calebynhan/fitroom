const STATUS_TEXT = { same: 'same', better: 'better', worse: 'WORSE', new: 'new (no baseline)', missing: 'NOT MEASURED', info: 'info, not compared' };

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
  const delta = def.better === 'lower' ? value - base : base - value;
  if (delta > tol + 1e-9) return 'worse';
  if (delta < -tol - 1e-9) return 'better';
  return 'same';
}

const meets = (def, value) => (value === null ? false : def.better === 'lower' ? value <= def.target : value >= def.target);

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
