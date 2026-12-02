// I4: the trousers pass again, without the GPU: the app's own dressPass (crop, composite) with a runner that returns
// the Space's saved raw output for the same crop (twopass_rawpass.cjs). With keepTop off it must reproduce the real
// run pixel for pixel; with it on, the top stays as the top pass drew it. Prints what the keep mask covers.
// Usage: node twopass_recomp.cjs <dir> <tag> <keepTop 0|1> <out name>
//   reads <dir>/appflow/<tag>_photo.img, _top.img, _bottoms_raw.img, _bottoms_garment.img, _bottoms_box.json
const { chromium } = require('playwright');
const fs = require('fs');
const DEV = process.env.FITROOM_DEV || 'http://localhost:5173'; // the app's dev server (cd web && npm run dev)
const [S, tag, keepArg, outName] = process.argv.slice(2);
const sniff = (f) => { const b = fs.readFileSync(f); return b.slice(0, 4).toString('latin1') === 'RIFF' ? 'image/webp' : b[0] === 0x89 ? 'image/png' : 'image/jpeg'; };
const url = (f) => `data:${sniff(f)};base64,${fs.readFileSync(f).toString('base64')}`;
const A = `${S}/appflow`;
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
  page.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text().slice(0, 300)); });
  await page.goto(`${DEV}/eval.html`);
  const res = await page.evaluate(async ({ photo, top, raw, garment, keepTop, wantBox }) => {
    const { bodyOf } = await import('/src/photos/body.ts');
    const { dressPass, frameFor } = await import('/src/tryon/pass.ts');
    const kt = await import('/src/tryon/keepTop.ts');
    const hl = await import('/src/tryon/hemLock.ts');
    const body = await bodyOf(photo);
    if (!body) return { error: 'no landmarks' };
    const box = await frameFor(top, photo, body, 'bottoms');
    const rawBlob = await (await fetch(raw)).blob();
    const garmentBlob = await (await fetch(garment)).blob();
    const run = async () => rawBlob;
    const t0 = performance.now();
    const made = await dressPass(top, photo, body, { blob: garmentBlob, type: 'flat-lay', category: 'bottoms', skinTone: true, keepTop }, run, () => {});
    const ms = Math.round(performance.now() - t0);
    // what the keep mask covers, at the model's size
    const rb = await createImageBitmap(rawBlob);
    const [w, h] = [rb.width, rb.height];
    rb.close();
    const crop = async (src) => { const b = await createImageBitmap(await (await fetch(src)).blob()); const c = new OffscreenCanvas(w, h); const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(b, box.x, box.y, box.w, box.h, 0, 0, w, h); const d = x.getImageData(0, 0, w, h).data; const size = [b.width, b.height]; b.close(); return { d, size }; };
    const p = await crop(photo);
    const t = await crop(top);
    const inBox = kt.bodyInBox(body, box, t.size[0], t.size[1]);
    const hem = hl.measureHem(p.d, t.d, w, h, inBox);
    const keep = kt.topKeep(p.d, t.d, w, h, inBox);
    let edges = null;
    if (keep) {
      edges = [];
      for (let x = 0; x < w; x += 1) { let e = -1; for (let y = h - 1; y >= 0; y -= 1) if (keep[y * w + x]) { e = y; break; } edges.push(e); }
    }
    const cols = edges ? edges.map((e, x) => [x, e]).filter(([, e]) => e >= 0) : [];
    return {
      box, wantBox, model: [w, h], ms, hem: hem && { row: Math.round(hem.row * 10) / 10, x0: hem.x0, x1: hem.x1 },
      keep: keep ? { x0: cols[0][0], x1: cols[cols.length - 1][0], lastKeptRow: { min: Math.min(...cols.map((c) => c[1])), max: Math.max(...cols.map((c) => c[1])) }, every24: cols.filter((_, i) => i % 24 === 0).map((c) => c.join(':')).join(' ') } : null,
      image: made.image,
    };
  }, { photo: url(`${A}/${tag}_photo.img`), top: url(`${A}/${tag}_top.img`), raw: url(`${A}/${tag}_bottoms_raw.img`), garment: url(`${A}/${tag}_bottoms_garment.img`), keepTop: keepArg === '1', wantBox: JSON.parse(fs.readFileSync(`${A}/${tag}_bottoms_box.json`, 'utf8')) });
  if (res.image) { fs.writeFileSync(`${A}/${tag}_${outName}.img`, Buffer.from(res.image.split(',')[1], 'base64')); delete res.image; }
  console.log(JSON.stringify(res, null, 1));
  await browser.close();
})();
