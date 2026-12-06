const { chromium } = require('playwright');
const fs = require('fs');
const DEV = process.env.FITROOM_DEV || 'http://localhost:5173';
const [S, photoPath, topPath, finishedPath, tag] = process.argv.slice(2);
const mime = (f) => (f.endsWith('.png') ? 'image/png' : f.endsWith('.jpg') ? 'image/jpeg' : 'image/webp');
const sniff = (f) => { const b = fs.readFileSync(f); return b.slice(0, 4).toString('latin1') === 'RIFF' ? 'image/webp' : b[0] === 0x89 ? 'image/png' : b[0] === 0xff ? 'image/jpeg' : mime(f); };
const url = (f) => `data:${sniff(f)};base64,${fs.readFileSync(f).toString('base64')}`;
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${DEV}/eval.html`);
  const res = await page.evaluate(async ({ photo, top, finished }) => {
    const { bodyOf } = await import('/src/photos/body.ts');
    const hl = await import('/src/tryon/hemLock.ts');
    const sl = await import('/src/tryon/sleeveLock.ts');
    const body = await bodyOf(photo);
    if (!body) return { error: 'no landmarks' };
    const size = async (src) => { const b = await createImageBitmap(await (await fetch(src)).blob()); const r = [b.width, b.height]; b.close(); return r; };
    const px = async (src, w, h) => { const b = await createImageBitmap(await (await fetch(src)).blob()); const c = new OffscreenCanvas(w, h); const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(b, 0, 0, w, h); return x.getImageData(0, 0, w, h).data; };
    const [W, H] = await size(finished);
    const k = Math.min(1, 640 / W);
    const [w, h] = [Math.round(W * k), Math.round(H * k)];
    const [before, topPx, finPx] = [await px(photo, w, h), await px(top, w, h), await px(finished, w, h)];
    const cm = hl.cmPerPx(body, w, h, 178);
    const hemTop = hl.measureHem(before, topPx, w, h, body);
    const hemFin = hl.measureHem(before, finPx, w, h, body);
    const same = hemTop ? hl.sameHem(before, topPx, finPx, w, h, body, hemTop, cm) : null;
    const r1 = (v) => Math.round(v * 10) / 10;
    const out = {
      size: [W, H], measuredAt: [w, h], cmPerPx: +cm.toFixed(4),
      hemTopOnly: hemTop && { row: r1(hemTop.row), x0: hemTop.x0, x1: hemTop.x1 },
      hemFinished: hemFin && { row: r1(hemFin.row), x0: hemFin.x0, x1: hemFin.x1 },
      bottomsPassMovedHemCm: hemTop && hemFin ? r1((hemFin.row - hemTop.row) * cm) : null,
      sameHem: same,
      hips: r1(((body[23].y + body[24].y) / 2) * h),
      wrists: [15, 16].map((i) => [Math.round(body[i].x * w), Math.round(body[i].y * h)]),
      sizes: {}, images: {}, targets: {},
    };
    const chart = { XS: [66, 43], S: [69, 45], M: [72, 47], L: [75, 49], XL: [77, 50] };
    for (const [name, [len, sleeve]] of Object.entries(chart)) {
      const t0 = performance.now();
      out.targets[name] = r1(hl.predictHemRow(body, w, h, 178, len));
      const lock = await hl.lockTopHem(finished, photo, body, 178, len, top, sleeve);
      if ('skipped' in lock) { out.sizes[name] = lock.skipped; continue; }
      const target = hl.predictHemRow(body, w, h, 178, len);
      const lockedPx = await px(lock.image, w, h);
      const again = hl.measureHem(before, lockedPx, w, h, body);
      const finAsJpeg = finPx;
      let handMax = 0;
      for (const i of [15, 16]) {
        const [cx, cy] = [Math.round(body[i].x * w), Math.round(body[i].y * h)];
        const rad = Math.round(3 / cm);
        for (let y = Math.max(0, cy - rad); y < Math.min(h, cy + rad); y += 1) for (let x = Math.max(0, cx - rad); x < Math.min(w, cx + rad); x += 1) {
          const p = (y * w + x) * 4;
          handMax = Math.max(handMax, Math.abs(lockedPx[p] - finAsJpeg[p]), Math.abs(lockedPx[p + 1] - finAsJpeg[p + 1]), Math.abs(lockedPx[p + 2] - finAsJpeg[p + 2]));
        }
      }
      const g2 = hl.garmentOf(before, lockedPx, w, h, body);
      const centre = (w * (body[11].x + body[12].x)) / 2;
      const ends = g2 ? ['left', 'right'].map((side) => { const arm = sl.armOf(body, w, h, side); const m = arm && sl.measureSleeve(g2, w, h, arm, cm, centre); return m ? r1(m.end * cm) : null; }) : null;
      out.sizes[name] = {
        movedCm: lock.movedCm, sleeves: lock.sleeves, ms: Math.round(performance.now() - t0),
        hemTargetRow: r1(target), hemAfterRow: again ? r1(again.row) : null, hemErrorCm: again ? r1((again.row - target) * cm) : null,
        sleeveTargetCm: r1(sleeve - sl.KAPPA * 178), sleeveEndsAfterCm: ends, handMaxDiff: handMax,
      };
      out.images[name] = lock.image;
    }
    return out;
  }, { photo: url(photoPath), top: url(topPath), finished: url(finishedPath) });
  if (res.images) {
    for (const [name, img] of Object.entries(res.images)) fs.writeFileSync(`${S}/twopass_${tag}_${name}.jpg`, Buffer.from(img.split(',')[1], 'base64'));
    delete res.images;
  }
  fs.writeFileSync(`${S}/twopass_${tag}.json`, JSON.stringify(res, null, 1));
  console.log(JSON.stringify(res, null, 1));
  if (errors.length) console.error('page errors:', JSON.stringify(errors));
  await browser.close();
})();
