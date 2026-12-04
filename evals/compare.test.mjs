import { describe, expect, it } from 'vitest';
import { baselineProblems, compareMetrics, formatTable, summarizeVitest } from './compare.mjs';

const DEFS = [
  { id: 'a.failed', group: 'Tests', label: 'failed', better: 'lower', kind: 'gate', must: 0 },
  { id: 'a.passed', group: 'Tests', label: 'passed', better: 'higher', kind: 'gate' },
  { id: 'b.drift', group: 'Photo', label: 'drift', better: 'lower', kind: 'gate', tolerance: 0.1, digits: 2 },
  { id: 'b.info', group: 'Photo', label: 'info only', kind: 'info', digits: 2 },
  { id: 'c.rate', group: 'Capabilities', label: 'rate', better: 'lower', kind: 'capability', target: 0.2, format: 'percent' },
];
const BASE = { 'a.failed': 0, 'a.passed': 100, 'b.drift': 1.5, 'b.info': 19.7, 'c.rate': 0.405 };
const statusOf = (rows, id) => rows.find((r) => r.id === id).status;

describe('compareMetrics', () => {
  it('passes when nothing is worse than its baseline', () => {
    const out = compareMetrics(DEFS, { ...BASE, 'a.passed': 101 }, BASE);
    expect(out.failed).toBe(false);
    expect(statusOf(out.rows, 'a.passed')).toBe('better');
    expect(statusOf(out.rows, 'a.failed')).toBe('same');
  });

  it('fails on a gate that got worse, in the direction that is worse for it', () => {
    expect(compareMetrics(DEFS, { ...BASE, 'a.failed': 1 }, BASE).failed).toBe(true);
    expect(compareMetrics(DEFS, { ...BASE, 'a.passed': 99 }, BASE).failed).toBe(true);
    expect(statusOf(compareMetrics(DEFS, { ...BASE, 'a.passed': 99 }, BASE).rows, 'a.passed')).toBe('worse');
  });

  it('allows noise within a tolerance, compared at the stored precision', () => {
    expect(compareMetrics(DEFS, { ...BASE, 'b.drift': 1.6 }, BASE).failed).toBe(false);
    expect(compareMetrics(DEFS, { ...BASE, 'b.drift': 1.604 }, BASE).failed).toBe(false); // rounds to 1.60
    expect(compareMetrics(DEFS, { ...BASE, 'b.drift': 1.61 }, BASE).failed).toBe(true);
  });

  it('fails when a gate could not be measured this time', () => {
    const out = compareMetrics(DEFS, { ...BASE, 'b.drift': null }, BASE);
    expect(out.failed).toBe(true);
    expect(statusOf(out.rows, 'b.drift')).toBe('missing');
  });

  it('never fails on a capability, but says when it got worse and whether it meets its target', () => {
    const out = compareMetrics(DEFS, { ...BASE, 'c.rate': 0.5 }, BASE);
    expect(out.failed).toBe(false);
    const row = out.rows.find((r) => r.id === 'c.rate');
    expect(row.status).toBe('worse');
    expect(row.meetsTarget).toBe(false);
    expect(compareMetrics(DEFS, { ...BASE, 'c.rate': 0.15 }, BASE).rows.find((r) => r.id === 'c.rate').meetsTarget).toBe(true);
  });

  it('shows info rows without comparing them, and new metrics without failing', () => {
    const out = compareMetrics(DEFS, { ...BASE, 'b.info': 40 }, { ...BASE, 'a.passed': undefined });
    expect(out.failed).toBe(false);
    expect(statusOf(out.rows, 'b.info')).toBe('info');
    expect(statusOf(out.rows, 'a.passed')).toBe('new');
  });
});

describe('baselineProblems', () => {
  it('refuses to make a failure the new normal', () => {
    expect(baselineProblems(DEFS, BASE, BASE)).toEqual([]);
    expect(baselineProblems(DEFS, { ...BASE, 'a.failed': 2 }, BASE)).toEqual(['failed (a.failed) is 2: it must be 0 before it becomes the baseline']);
    expect(baselineProblems(DEFS, { ...BASE, 'b.drift': null }, BASE)).toEqual(['drift (b.drift) was not measured']);
  });

  it('refuses a worse gate unless that metric is named as meant to move; capabilities may move', () => {
    const worse = { ...BASE, 'a.passed': 90, 'c.rate': 0.6 };
    expect(baselineProblems(DEFS, worse, BASE)).toEqual(['passed (a.passed) is worse (100 -> 90): pass --accept-worse a.passed if that is meant']);
    expect(baselineProblems(DEFS, worse, BASE, ['a.passed'])).toEqual([]);
    expect(baselineProblems(DEFS, worse, {})).toEqual([]); // the first baseline: nothing to be worse than
  });
});

describe('formatTable', () => {
  it('prints one line per metric under its group, with the baseline, the value now and the change', () => {
    const text = formatTable(compareMetrics(DEFS, { ...BASE, 'a.failed': 1, 'c.rate': 0.4 }, BASE).rows);
    expect(text).toMatch(/Tests/);
    expect(text).toMatch(/failed\s+0\s+1\s+\+1\s+WORSE/);
    expect(text).toMatch(/rate\s+40\.5%\s+40\.0%\s+-0\.5 pt\s+better · target ≤ 20\.0%, not met \(allowed\)/);
  });
});

describe('summarizeVitest', () => {
  const json = {
    testResults: [
      { name: '/repo/web/src/tryon/hemLock.test.ts', status: 'passed', assertionResults: [{ status: 'passed' }, { status: 'passed' }] },
      { name: '/repo/web/src/other.test.ts', status: 'failed', assertionResults: [{ status: 'passed' }, { status: 'failed' }, { status: 'skipped' }] },
      { name: '/repo/api/broken.test.ts', status: 'failed', message: 'Cannot find module', assertionResults: [] },
    ],
  };

  it('counts tests, and a file that did not load as a failure', () => {
    expect(summarizeVitest(json)).toEqual({ files: 3, passed: 3, failed: 2, skipped: 1 });
  });

  it('counts a run that failed outside every test file once, unless a filter picks files', () => {
    const crashed = { success: false, testResults: [{ name: '/repo/a.test.ts', status: 'passed', assertionResults: [{ status: 'passed' }] }] };
    expect(summarizeVitest(crashed)).toEqual({ files: 1, passed: 1, failed: 1, skipped: 0 });
    expect(summarizeVitest(crashed, () => true).failed).toBe(0);
    expect(summarizeVitest({ ...crashed, success: true }).failed).toBe(0);
  });

  it('counts only the files a filter picks', () => {
    expect(summarizeVitest(json, (name) => /hemLock/.test(name))).toEqual({ files: 1, passed: 2, failed: 0, skipped: 0 });
  });
});
