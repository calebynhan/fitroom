// I4: the app's own two-pass try-on, for real, in Chromium: the photo -> the top (crop, Space, composite) -> the
// trousers on that composite, with the shipped code (photos/body.ts, tryon/pass.ts, tryon/space.ts). Each pass is saved
// as soon as it is made and reused on a rerun, so a failure never costs a pass twice. Two GPU passes.
// Needs the dev server (VITE_TRYON_SPACE picks the Space) and Playwright; from a cloud session, HTTPS_PROXY.
// Usage: node twopass_passes.cjs <dir> <tag> <photo> <top garment photo> <top hex> <bottom garment photo> <bottom hex>
//   -> <dir>/appflow/<tag>_photo.img, _top.img (the photo wearing the top), _finished.img
const { chromium } = require('playwright');
const fs = require('fs');
const DEV = process.env.FITROOM_DEV || 'http://localhost:5173'; // the app's dev server (cd web && npm run dev)
const [S, tag, photoPath, topGarment, topHex, bottomGarment, bottomHex] = process.argv.slice(2);
const sniff = (f) => { const b = fs.readFileSync(f); return b.slice(0, 4).toString('latin1') === 'RIFF' ? 'image/webp' : b[0] === 0x89 ? 'image/png' : 'image/jpeg'; };
const url = (f) => `data:${sniff(f)};base64,${fs.readFileSync(f).toString('base64')}`;
const out = `${S}/appflow`;
fs.mkdirSync(out, { recursive: true });
const saved = (name) => { const f = `${out}/${tag}_${name}.img`; return fs.existsSync(f) ? url(f) : null; };
(async () => {
  const browser = await chromium.launch({ proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost' } });
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
  page.on('console', (m) => { const t = m.text(); if (t.startsWith('[run]') || m.type() === 'warning' || m.type() === 'error') console.log(t.slice(0, 300)); });
  await page.exposeFunction('saveFile', (name, dataUrl) => fs.writeFileSync(`${out}/${tag}_${name}.img`, Buffer.from(dataUrl.split(',')[1], 'base64')));
  await page.goto(`${DEV}/eval.html`);
  const res = await page.evaluate(async ({ photoSrc, topSrc, topHex, bottomSrc, bottomHex, savedPhoto, savedTop, savedFinished }) => {
    const { bodyOf } = await import('/src/photos/body.ts');
    const { preparePhoto } = await import('/src/photos/prepare.ts');
    const { dressPass } = await import('/src/tryon/pass.ts');
    const space = await import('/src/tryon/space.ts');
    const { loadGarmentPhoto } = await import('/src/tryon/garment.ts');
    const { skinColouredHex } = await import('/src/tryon/composite.ts');
    const log = (...a) => console.log('[run]', ...a);
    // the photo as the app prepares it (front slot: at most 1536 px, JPEG)
    let photo = savedPhoto;
    if (!photo) {
      const blob = await (await fetch(photoSrc)).blob();
      const prepared = await preparePhoto(new File([blob], 'front.png', { type: blob.type }), 'front');
      photo = prepared.dataUrl;
      await window.saveFile('photo', photo);
      log('photo prepared', prepared.width, prepared.height);
    }
    const body = await bodyOf(photo);
    log('landmarks', body ? 'found' : 'none', 'space', space.SPACES.map((s) => s.id).join(', '));
    const result = { landmarks: Boolean(body), passes: [] };
    const pass = async (base, src, hex, category, name) => {
      const g = await loadGarmentPhoto(src);
      if (!g) throw new Error('no garment photo');
      const t0 = performance.now();
      let last = '';
      const made = await dressPass(base, photo, body, { blob: g.blob, type: g.type, category, skinTone: skinColouredHex(hex) }, space.runSpace, (s) => {
        const now = s.kind === 'queued' ? `queued ${s.position ?? '?'}` : 'running';
        if (now !== last) log(name, (last = now));
      });
      const seconds = Math.round((performance.now() - t0) / 100) / 10;
      await window.saveFile(name, made.image);
      result.passes.push({ name, type: g.type, skinTone: skinColouredHex(hex), box: made.box, seconds, space: space.connectedSpace.id });
      log(name, 'done in', seconds, 's on', space.connectedSpace.id);
      return made.image;
    };
    try {
      const top = savedTop ?? (await pass(photo, topSrc, topHex, 'tops', 'top'));
      if (savedTop) log('top pass reused');
      if (!savedFinished) await pass(top, bottomSrc, bottomHex, 'bottoms', 'finished');
      else log('finished photo reused');
      result.ok = true;
    } catch (err) {
      result.ok = false;
      result.error = { message: String(err && err.message), quota: Boolean(err && err.quota), retryable: Boolean(err && err.retryable), detail: err && err.detail };
    }
    return result;
  }, {
    photoSrc: url(photoPath), topSrc: url(topGarment), topHex, bottomSrc: url(bottomGarment), bottomHex,
    savedPhoto: saved('photo'), savedTop: saved('top'), savedFinished: saved('finished'),
  });
  console.log(JSON.stringify(res, null, 1));
  await browser.close();
  process.exit(res.ok ? 0 : 3);
})();
