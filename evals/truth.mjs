import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const GROUP = (brand) => `Ground truth, ${brand}: real photos of a person in two sizes vs FitRoom's photo at each size`;
const key = (brand) => brand.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const EMPTY = { cases: 0, photos: 0, sizeRight: null, hemErrorCm: null, hemStepErrorCm: null, widthStepErrorCm: null };

export function truthMetrics(brands, baseline = {}) {
  const defs = [];
  const values = {};
  const seen = new Set(brands.map((b) => key(b.brand)));
  const gone = [...new Set(Object.keys(baseline).map((id) => id.split('.')[1]))].filter((k) => !seen.has(k)).map((k) => ({ ...EMPTY, brand: k }));
  for (const b of [...brands, ...gone]) {
    const k = key(b.brand);
    const group = GROUP(b.brand);
    const add = (def, value) => {
      defs.push({ ...def, id: `truth.${k}.${def.id}`, group });
      values[`truth.${k}.${def.id}`] = value;
    };
    add({ id: 'cases', label: 'items photographed (people x items)', kind: 'info' }, b.cases);
    add({ id: 'photos', label: 'photos scored (one per size worn)', kind: 'info' }, b.photos);
    add({ id: 'sizeRight', label: 'recommended size = the size that fit', kind: 'gate', better: 'higher', format: 'percent' }, b.sizeRight);
    add({ id: 'hemErrorCm', label: 'hem: FitRoom vs the real photo, cm', kind: 'gate', better: 'lower', digits: 1, tolerance: 0.3 }, b.hemErrorCm);
    add({ id: 'hemStepErrorCm', label: 'hem: the step between two sizes, error in cm', kind: 'gate', better: 'lower', digits: 1, tolerance: 0.3 }, b.hemStepErrorCm);
    add({ id: 'widthStepErrorCm', label: 'width: the step between two sizes, error in cm', kind: 'gate', better: 'lower', digits: 1, tolerance: 0.3 }, b.widthStepErrorCm);
  }
  return { defs, values };
}

export function truthBaselineFile(dir) {
  return join(dir, 'baseline.json');
}

export async function readTruthBaseline(dir) {
  const file = truthBaselineFile(dir);
  if (!existsSync(file)) return null;
  return JSON.parse(await readFile(file, 'utf8'));
}

export async function writeTruthBaseline(dir, metrics, commit) {
  await writeFile(truthBaselineFile(dir), `${JSON.stringify({ updatedAt: new Date().toISOString(), commit, metrics }, null, 2)}\n`);
}
