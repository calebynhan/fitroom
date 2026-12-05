#!/usr/bin/env node
// npm run eval: the vitest suites (web, and api + scripts + evals at the root), the sizing sweep over the shipped size
// pick and fit card, and metrics.ts on the try-on fixtures (web/e2e/eval.mjs), compared with evals/baseline.json.
// Prints a table; fails when any gated metric is worse than its baseline. Capabilities are recorded and never fail.
// Evidence (the table, every metric, the logs) goes to evals/evidence/<time>/.
//
//   npm run eval                          compare with the baseline; exit 0 = none worse, 1 = worse, 2 = couldn't run
//   npm run eval -- --update-baseline     the same, then write today's values as the baseline; refused while a count
//                                         of failures isn't 0, a gate wasn't measured or a gate is worse, unless
//                                         that gate is named: --accept-worse tests.web.passed,sizing.cases
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { baselineProblems, compareMetrics, formatTable } from './compare.mjs';
import { METRICS, notes, valuesOf } from './metrics.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = join(ROOT, 'web');
const BASELINE = join(ROOT, 'evals', 'baseline.json');
/** A step that runs longer than this is stopped (the whole eval takes under 10 s). */
const STEP_TIMEOUT_MS = 10 * 60_000;

const stamp = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '-');

function commit() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

/**
 * Runs a command with its output in `log`; resolves with its exit code, or null when it ran past STEP_TIMEOUT_MS and
 * was killed (then without waiting for its output to close: a worker it left behind may still hold the pipes).
 */
function run(cmd, args, cwd, log) {
  return new Promise((resolve, reject) => {
    const out = createWriteStream(log);
    const child = spawn(cmd, args, { cwd, env: { ...process.env, FORCE_COLOR: '0' } });
    let done = false;
    const finish = (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      out.end(() => resolve(code));
    };
    const timer = setTimeout(() => {
      out.write(`\n[eval] stopped after ${STEP_TIMEOUT_MS / 60_000} min\n`);
      child.kill('SIGKILL');
      child.once('exit', () => finish(null));
    }, STEP_TIMEOUT_MS);
    child.stdout.pipe(out, { end: false });
    child.stderr.pipe(out, { end: false });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', finish);
  });
}

async function readJson(file, what, log) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    throw new Error(`${what} gave no results: see ${relative(process.cwd(), log)}`);
  }
}

/**
 * The three steps, one after another: side by side, two vitest worker pools, vite and Chromium made the sleeve lock's
 * 0.7 s test take 7 s and fail on vitest's 5 s timeout. vitest exits 1 when a test fails; its JSON says which, so only
 * a missing JSON stops the eval.
 */
async function collect(dir) {
  const vitest = (cwd, args, name) => {
    const json = join(dir, `${name}.json`);
    const log = join(dir, `${name}.log`);
    const bin = join(cwd, 'node_modules', '.bin', 'vitest');
    return run(bin, ['run', ...args, '--reporter=default', '--reporter=json', `--outputFile.json=${json}`], cwd, log).then(() => readJson(json, `vitest (${name})`, log));
  };
  const measure = async () => {
    const [json, log] = [join(dir, 'measure.json'), join(dir, 'measure.log')];
    const code = await run(process.execPath, [join(WEB, 'e2e', 'eval.mjs'), '--out', json], WEB, log);
    if (code !== 0) throw new Error(`the sizing sweep / photo scores did not run (exit ${code}): see ${relative(process.cwd(), log)}`);
    return readJson(json, 'web/e2e/eval.mjs', log);
  };
  const webTests = await vitest(WEB, [], 'vitest-web');
  const rootTests = await vitest(ROOT, ['api', 'scripts', 'evals'], 'vitest-root');
  return { rootTests, webTests, measure: await measure() };
}

async function readBaseline() {
  try {
    return JSON.parse(await readFile(BASELINE, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw new Error(`evals/baseline.json is not valid JSON: ${err.message}`);
  }
}

async function writeBaseline(values) {
  const metrics = Object.fromEntries(compareMetrics(METRICS, values, {}).rows.filter((r) => r.kind !== 'info').map((r) => [r.id, r.value]));
  const file = {
    '//': 'npm run eval fails when a gated metric is worse than this. Rewrite with `npm run eval -- --update-baseline`, only for a change that is meant.',
    updatedAt: new Date().toISOString(),
    commit: commit(),
    metrics,
  };
  await writeFile(BASELINE, `${JSON.stringify(file, null, 2)}\n`);
}

function summary(result, hadBaseline) {
  const worse = result.rows.filter((r) => r.kind === 'gate' && (r.status === 'worse' || r.status === 'missing'));
  const caps = result.rows.filter((r) => r.kind === 'capability');
  const capText = `capabilities: ${caps.filter((r) => r.meetsTarget).length}/${caps.length} at target${caps.some((r) => r.status === 'worse') ? ', some worse than baseline (allowed)' : ''}`;
  if (!hadBaseline) return `NO BASELINE: nothing compared · ${capText} · run \`npm run eval -- --update-baseline\``;
  return worse.length ? `FAIL: ${worse.length} worse than baseline (${worse.map((r) => r.id).join(', ')}) · ${capText}` : `PASS: none worse than baseline · ${capText}`;
}

async function main() {
  const { values: args } = parseArgs({ options: { 'update-baseline': { type: 'boolean', default: false }, 'accept-worse': { type: 'string', default: '' } } });
  const accept = args['accept-worse'].split(',').map((s) => s.trim()).filter(Boolean);
  const unknown = accept.filter((id) => !METRICS.some((m) => m.id === id));
  if (unknown.length) throw new Error(`--accept-worse: no metric ${unknown.join(', ')} (ids are in evals/metrics.mjs and baseline.json)`);
  const dir = join(ROOT, 'evals', 'evidence', stamp());
  await mkdir(dir, { recursive: true });
  const startedAt = new Date().toISOString();
  const data = await collect(dir);
  const values = valuesOf(data);
  const baseline = await readBaseline();
  const result = compareMetrics(METRICS, values, baseline?.metrics ?? {});
  const table = formatTable(result.rows);
  const lines = [`Baseline: ${baseline ? `${baseline.updatedAt} (${baseline.commit ?? 'no commit'})` : 'none'} · now: ${commit() ?? 'no commit'}`, '', table, '', ...notes(data), '', summary(result, Boolean(baseline))];
  console.log(lines.join('\n'));
  await writeFile(join(dir, 'table.txt'), `${lines.join('\n')}\n`);
  const report = { startedAt, finishedAt: new Date().toISOString(), commit: commit(), baseline: baseline && { updatedAt: baseline.updatedAt, commit: baseline.commit }, failed: result.failed, rows: result.rows.map((r) => ({ ...r, unrounded: values[r.id] })), sizing: data.measure.sizing, photo: data.measure.photo, page: data.measure.page };
  await writeFile(join(dir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`evidence: ${relative(process.cwd(), dir)}/`);
  if (!args['update-baseline']) return result.failed ? 1 : 0;
  const problems = baselineProblems(METRICS, values, baseline?.metrics ?? {}, accept);
  if (problems.length) {
    console.log(`\nbaseline NOT updated:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    return 1;
  }
  await writeBaseline(values);
  console.log(`\nbaseline updated: ${relative(process.cwd(), BASELINE)}`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`eval could not run: ${err?.message ?? err}`);
    process.exit(2);
  },
);
