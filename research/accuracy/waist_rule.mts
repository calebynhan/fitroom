// How often a typed waist moves a top up a size, and how much room the smaller size had at the waist.
// Run: node waist_rule.mts <size_bodies.json>  (from bodym_export.py)
import { readFileSync } from 'node:fs';
import { pickSize, chartSizes } from '../../api/_lib/fit/sizing.ts';
const bodies = JSON.parse(readFileSync(process.argv[2], 'utf8')).filter((b: any) => b.full);
const items = JSON.parse(readFileSync(new URL('../../web/public/catalog.json', import.meta.url), 'utf8')).items.filter((i: any) => i.sizeChart && i.slot === 'top');
let n = 0, up = 0; const ease: number[] = []; const perItem: Record<string, [number, number]> = {};
let hasHem = 0;
for (const it of items) if (Object.values(it.sizeChart).some((s: any) => s.garment?.waistCm || s.garment?.hemCm)) hasHem++;
for (const b of bodies) for (const it of items) {
  const mk = (waist: boolean) => ({ heightCm: b.H, weightKg: b.W, ...b.truth, inseamCm: 80, measured: { chestCm: true, waistCm: waist, hipsCm: false, inseamCm: false } });
  const a = pickSize(it, mk(false) as any), w = pickSize(it, mk(true) as any);
  if (!a?.fits || !w) continue;
  n++; perItem[it.name] ??= [0, 0]; perItem[it.name][0]++;
  if (a.size !== w.size) { up++; perItem[it.name][1]++; const g = it.sizeChart[a.size].garment; if (g?.chestCm) ease.push(g.chestCm - b.truth.waistCm); }
}
ease.sort((x, y) => x - y);
const q = (p: number) => ease[Math.floor(p * (ease.length - 1))].toFixed(1);
console.log(`tops with a garment waist/hem measurement: ${hasHem}/${items.length}`);
console.log(`typed true waist pushes the top up: ${(100 * up / n).toFixed(1)}% of ${n} body x top cases`);
console.log(`room at the waist in the chest-only size (garment chest - body waist), cm: p10 ${q(0.1)} median ${q(0.5)} p90 ${q(0.9)}; under 8 cm (close): ${(100 * ease.filter((e) => e < 8).length / ease.length).toFixed(0)}%, negative: ${(100 * ease.filter((e) => e < 0).length / ease.length).toFixed(0)}%`);
for (const [k, [t, u]] of Object.entries(perItem).sort((a, b) => b[1][1] / b[1][0] - a[1][1] / a[1][0]).slice(0, 6)) console.log('  ', k, `${(100 * u / t).toFixed(0)}%`);
