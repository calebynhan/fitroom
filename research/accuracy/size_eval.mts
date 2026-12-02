// Size-pick accuracy on BodyM men: the size the shipped code picks from each estimate vs the size from the true
// (scan) measurements. Run: node size_eval.mts <size_bodies.json> web/public/catalog.json
import { readFileSync } from 'node:fs';
import { pickSize, sizeAdvice, chartSizes } from '../../api/_lib/fit/sizing.ts';

const bodies = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const items = JSON.parse(readFileSync(process.argv[3], 'utf8')).items.filter((i: any) => i.sizeChart);
const methods = ['ansur', 'hw', 'photo_clean', 'photo_clothed', 'tape2'];

function body(b: any, m: any, measured: Record<string, boolean>) {
  return { heightCm: b.H, weightKg: b.W, chestCm: m.chestCm, waistCm: m.waistCm, hipsCm: m.hipsCm, inseamCm: 80, measured };
}

for (const subset of ['testA', 'testB']) {
  const bs = bodies.filter((b: any) => b.split === subset && b.full);
  console.log(`== ${subset}, whole body in frame, ${bs.length} photos x ${items.length} items`);
  for (const slot of ['top', 'bottom']) {
    const its = items.filter((i: any) => i.slot === slot);
    for (const m of methods) {
      let n = 0, exact = 0, small = 0, big = 0, far = 0, bl = 0, blCover = 0, notBlWrong = 0;
      for (const b of bs) {
        const truthBody = body(b, b.truth, { chestCm: slot === 'top', waistCm: slot === 'bottom', hipsCm: false, inseamCm: false });
        // what the shopper would type: tape = the deciding measurement only; every other method types nothing
        const typed: Record<string, boolean> = { chestCm: m === 'tape2' && slot === 'top', waistCm: m === 'tape2' && slot === 'bottom', hipsCm: false, inseamCm: false };
        const est = { ...b.est[m] };
        if (m === 'tape2') for (const k of ['chestCm', 'waistCm', 'hipsCm']) if (!typed[k]) est[k] = b.est.ansur[k];
        const estBody = body(b, est, typed);
        for (const it of its) {
          const t = pickSize(it, truthBody as any);
          const e = sizeAdvice(it, estBody as any);
          if (!t || !e || !t.fits) continue; // only bodies the item has a size for
          const sizes = chartSizes(it);
          const d = sizes.indexOf(e.size) - sizes.indexOf(t.size);
          n++;
          if (d === 0) exact++;
          else if (d < 0) small++;
          else big++;
          if (Math.abs(d) >= 2) far++;
          if (e.borderline) {
            bl++;
            if (e.borderline.sizes.includes(t.size)) blCover++;
          } else if (d !== 0) notBlWrong++;
        }
      }
      const pct = (x: number) => `${((100 * x) / n).toFixed(1)}%`;
      console.log(
        `  ${slot.padEnd(6)} ${m.padEnd(13)} right ${pct(exact)}  too small ${pct(small)}  too big ${pct(big)}  2+ off ${pct(far)}  | labelled borderline ${pct(bl)}, true size inside ${bl ? ((100 * blCover) / bl).toFixed(0) : '-'}%; wrong and not labelled ${pct(notBlWrong)}  (n=${n})`,
      );
    }
  }
}
