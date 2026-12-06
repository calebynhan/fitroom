import { readFileSync, writeFileSync } from 'node:fs';
import { fetchUniqlo } from '../../../api/_lib/uniqloClient.ts';

type Chart = { sizeChart?: { sizeCode: string; sizeParts: { code: string; measurements: { value: string; unit: string }[] }[] }[] };
const NET = { timeoutMs: 15000, retries: 2, retryDelayMs: 800 };
const items = (JSON.parse(readFileSync('web/public/catalog.json', 'utf8')) as { items: { id: string; slot: string }[] }).items;
const out: Record<string, Record<string, Record<string, number>>> = {};
for (const market of ['jp', 'us'] as const) {
  const lang = market === 'jp' ? 'ja' : 'en';
  for (const it of items) {
    const r = await fetchUniqlo<Chart[] | { result?: Chart[] }>(
      `https://www.uniqlo.com/${market}/api/commerce/v5/${lang}/products/size-charts?productIdsWithColorCode=${it.id}&includeBodyMeasurements=true`,
      NET,
    );
    if (!r.ok) {
      console.log(market, it.id, r.reason);
      continue;
    }
    const list = Array.isArray(r.data) ? r.data : (r.data.result ?? []);
    const chart = list[0]?.sizeChart ?? [];
    for (const s of chart) {
      const parts: Record<string, number> = {};
      for (const p of s.sizeParts) {
        const cm = p.measurements.find((m) => m.unit === 'cm');
        if (cm && Number.isFinite(Number(cm.value))) parts[p.code] = Number(cm.value);
      }
      ((out[`${market}:${it.id}`] ??= {})[s.sizeCode] = parts);
    }
  }
}
writeFileSync('research/accuracy/data/width/charts.json', JSON.stringify(out));
console.log(Object.keys(out).length, 'charts');
