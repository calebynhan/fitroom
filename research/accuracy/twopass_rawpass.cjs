// I4: one real pass through the app's runner that also keeps the model's raw output and the crop it was shown, so the
// compositing can be repeated without the GPU (twopass_recomp.cjs). One GPU pass.
// Usage: node twopass_rawpass.cjs <dir> <name> <photo> <base (photo or photo wearing the top)> <garment photo> <tops|bottoms>
//   -> <dir>/appflow/<name>_person.img, _garment.img, _raw.img, _box.json
const { chromium } = require('playwright');
const fs = require('fs');
const DEV = process.env.FITROOM_DEV || 'http://localhost:5173'; // the app's dev server (cd web && npm run dev)
const [S, name, photoPath, basePath, garmentPath, category] = process.argv.slice(2);
const sniff = (f) => { const b = fs.readFileSync(f); return b.slice(0, 4).toString('latin1') === 'RIFF' ? 'image/webp' : b[0] === 0x89 ? 'image/png' : 'image/jpeg'; };
const url = (f) => `data:${sniff(f)};base64,${fs.readFileSync(f).toString('base64')}`;
(async () => {
  const browser = await chromium.launch({ proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost' } });
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.text().startsWith('[run]')) console.log(m.text()); });
  await page.exposeFunction('saveFile', (n, dataUrl) => fs.writeFileSync(`${S}/appflow/${n}`, Buffer.from(dataUrl.split(',')[1], 'base64')));
  await page.goto(`${DEV}/eval.html`);
  const res = await page.evaluate(async ({ photo, base, garmentSrc, category, name }) => {
    const { bodyOf } = await import('/src/photos/body.ts');
    const { frameFor, blobToDataUrl } = await import('/src/tryon/pass.ts');
    const { cropImage } = await import('/src/tryon/frame.ts');
    const space = await import('/src/tryon/space.ts');
    const { loadGarmentPhoto } = await import('/src/tryon/garment.ts');
    const body = await bodyOf(photo);
    const box = await frameFor(base, photo, body, category);
    const person = box ? await cropImage(base, box) : await (await fetch(base)).blob();
    const g = await loadGarmentPhoto(garmentSrc);
    await window.saveFile(`${name}_person.img`, await blobToDataUrl(person));
    await window.saveFile(`${name}_garment.img`, await blobToDataUrl(g.blob));
    const t0 = performance.now();
    try {
      const out = await space.runSpace(person, g.blob, category, g.type, (s) => console.log('[run]', s.kind, s.position ?? ''));
      await window.saveFile(`${name}_raw.img`, await blobToDataUrl(out));
      return { ok: true, box, type: g.type, seconds: Math.round((performance.now() - t0) / 100) / 10, bytes: out.size, mime: out.type };
    } catch (err) { return { ok: false, box, error: String(err && err.message), detail: err && err.detail }; }
  }, { photo: url(photoPath), base: url(basePath), garmentSrc: url(garmentPath), category, name });
  fs.writeFileSync(`${S}/appflow/${name}_box.json`, JSON.stringify(res));
  console.log(JSON.stringify(res));
  await browser.close();
})();
