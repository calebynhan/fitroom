#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const [outRoot, ...labels] = process.argv.slice(2);
if (!outRoot || !labels.length) throw new Error('usage: table.mjs <out dir> <label> [label...]');
const f = (v, d = 2) => (v === null || v === undefined || Number.isNaN(v) ? '-' : Number(v).toFixed(d));
const median = (xs) => {
  const s = xs.filter((x) => typeof x === 'number').sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};

const rows = [];
const summary = [];
for (const label of labels) {
  const { results } = JSON.parse(await readFile(join(outRoot, label, 'results.json'), 'utf8'));
  const ok = results.filter((r) => !r.error);
  for (const r of results) {
    if (r.error) {
      rows.push(`| ${label} | ${r.person} | ${r.garment} | failed: ${r.error.slice(0, 60)} | | | | | | | |`);
      continue;
    }
    const s = r.scores;
    const last = r.stats?.lastPass ?? {};
    rows.push(
      `| ${label} | ${r.person} | ${r.garment} | ${r.rawSize.join('x')} | ${f(s.model.detail)} | ${f(s.full.detail)} | ${f(s.at576.detail)} | ${f(s.full.aboveGarment)} | ${f(s.full.colourDE, 1)} | ${f(last.seconds, 1)} / ${f(r.seconds, 1)} | ${f(last.peakAllocatedGb, 1)} |`,
    );
  }
  for (const person of [...new Set(ok.map((r) => r.person))]) {
    const mine = ok.filter((r) => r.person === person);
    const by = (pick) => median(mine.map(pick));
    summary.push(
      `| ${label} | ${person} | ${mine[0]?.stats?.label ?? '-'} | ${mine[0]?.rawSize?.join('x') ?? '-'} | ${f(by((r) => r.scores.model.detail))} | ${f(by((r) => r.scores.full.detail))} | ${f(by((r) => r.scores.at576.detail))} | ${f(by((r) => r.scores.full.aboveGarment))} | ${f(by((r) => r.scores.full.colourDE), 1)} | ${f(median(ok.slice(1).map((r) => r.stats?.lastPass?.seconds)), 1)} | ${f(Math.max(...ok.map((r) => r.stats?.lastPass?.peakAllocatedGb ?? 0)), 1)} | ${f(Math.max(...ok.map((r) => r.stats?.lastPass?.deviceUsedGb ?? 0)), 1)} |`,
    );
  }
}
console.log('| run | photo | model | raw output | detail, model grid | detail, photo | detail, 576 wide | identity drift | colour dE | s/pass (server, median after the first) | peak GPU GB (process) | GPU GB used (device) |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|');
console.log(summary.join('\n'));
console.log('');
console.log('| run | photo | garment | raw output | detail, model grid | detail, photo | detail, 576 wide | identity drift | colour dE | s (server / client) | peak GPU GB |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|');
console.log(rows.join('\n'));
