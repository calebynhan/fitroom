#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { baselineProblems, compareMetrics, formatTable } from './compare.mjs';
import { METRICS, notes, valuesOf } from './metrics.mjs';
import { readTruthBaseline, truthMetrics, writeTruthBaseline } from './truth.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = join(ROOT, 'web');
const BASELINE = join(ROOT, 'evals', 'baseline.json');
const STEP_TIMEOUT_MS = 10 * 60_000;

const stamp = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '-');

function commit() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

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

function truthFolder() {
  const dir = process.env.FITROOM_TRUTH ?? join(ROOT, '..', 'fitroom-truth');
  return existsSync(join(dir, 'truth.json')) ? dir : null;
}

async function groundTruth(dir, evidence) {
  const [json, log] = [join(evidence, 'truth.json'), join(evidence, 'truth.log')];
  const code = await run(process.execPath, [join(WEB, 'e2e', 'truth.mjs'), '--dir', dir, '--out', json], WEB, log);
  if (code !== 0) throw new Error(`the ground truth did not run (exit ${code}): see ${relative(process.cwd(), log)}`);
  return readJson(json, 'web/e2e/truth.mjs', log);
}

async function truthPart(evidence, update, accept) {
  const dir = truthFolder();
  if (!dir) return { lines: ['Ground truth: none (no fitroom-truth/truth.json next to the repo, or FITROOM_TRUTH; docs/ground-truth.md)'], failed: false, code: 0 };
  const truth = await groundTruth(dir, evidence);
  const baseline = await readTruthBaseline(dir);
  const { defs, values } = truthMetrics(truth.brands, baseline?.metrics ?? {});
  const result = compareMetrics(defs, values, baseline?.metrics ?? {});
  const skipped = truth.skipped.map((s) => `  skipped: ${s.case}: ${s.why}`);
  const lines = [`Ground truth (${truth.cases.length} items, baseline in the truth folder: ${baseline ? baseline.updatedAt : 'none'})`, '', formatTable(result.rows), ...skipped];
  if (!update) return { lines, failed: result.failed, code: 0 };
  const problems = baselineProblems(defs, values, baseline?.metrics ?? {}, accept);
  if (problems.length) return { lines: [...lines, '', `ground-truth baseline NOT updated:\n${problems.map((p) => `  - ${p}`).join('\n')}`], failed: result.failed, code: 1 };
  await writeTruthBaseline(dir, Object.fromEntries(result.rows.filter((r) => r.kind !== 'info').map((r) => [r.id, r.value])), commit());
  return { lines: [...lines, '', 'ground-truth baseline updated (in the truth folder)'], failed: false, code: 0 };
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
  const unknown = accept.filter((id) => !METRICS.some((m) => m.id === id) && !id.startsWith('truth.'));
  if (unknown.length) throw new Error(`--accept-worse: no metric ${unknown.join(', ')} (ids are in evals/metrics.mjs and baseline.json)`);
  const dir = join(ROOT, 'evals', 'evidence', stamp());
  await mkdir(dir, { recursive: true });
  const startedAt = new Date().toISOString();
  const data = await collect(dir);
  const values = valuesOf(data);
  const baseline = await readBaseline();
  const result = compareMetrics(METRICS, values, baseline?.metrics ?? {});
  const table = formatTable(result.rows);
  const truth = await truthPart(dir, args['update-baseline'], accept);
  const truthVerdict = truth.failed ? ' · GROUND TRUTH WORSE than its baseline' : '';
  const lines = [`Baseline: ${baseline ? `${baseline.updatedAt} (${baseline.commit ?? 'no commit'})` : 'none'} · now: ${commit() ?? 'no commit'}`, '', table, '', ...notes(data), '', ...truth.lines, '', `${summary(result, Boolean(baseline))}${truthVerdict}`];
  console.log(lines.join('\n'));
  await writeFile(join(dir, 'table.txt'), `${lines.join('\n')}\n`);
  const report = { startedAt, finishedAt: new Date().toISOString(), commit: commit(), baseline: baseline && { updatedAt: baseline.updatedAt, commit: baseline.commit }, failed: result.failed, rows: result.rows.map((r) => ({ ...r, unrounded: values[r.id] })), sizing: data.measure.sizing, photo: data.measure.photo, page: data.measure.page };
  await writeFile(join(dir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`evidence: ${relative(process.cwd(), dir)}/`);
  if (!args['update-baseline']) return result.failed || truth.failed ? 1 : 0;
  if (truth.code) return truth.code;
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
