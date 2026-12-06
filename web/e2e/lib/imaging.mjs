import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { STAND_IN_BACKDROP } from './stand-ins.mjs';

const TOOLS = fileURLToPath(new URL('./image-tools.browser.js', import.meta.url));

export function sniffImage(bytes) {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

export async function startImaging({ personPath, resultPath }) {
  const [person, result] = await Promise.all([readFile(personPath), readFile(resultPath)]);
  const personType = sniffImage(person);
  const resultType = sniffImage(result);
  if (!personType || !resultType) throw new Error('fixtures must be JPEG, PNG or WebP images');

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<!doctype html><title>fitroom image tools</title>');
    await page.addScriptTag({ path: TOOLS });
    const size = await page.evaluate((args) => window.fitroomImageTools.init(args), {
      personB64: person.toString('base64'),
      personType,
      resultB64: result.toString('base64'),
      resultType,
    });
    return {
      size,
      async answer(bytes, { unchanged = false } = {}) {
        const type = sniffImage(bytes);
        if (!type) throw new Error('the person image sent to the Space is not an image');
        const out = await page.evaluate((args) => window.fitroomImageTools.answer(args), { cropB64: bytes.toString('base64'), cropType: type, unchanged });
        return { ...out, bytes: Buffer.from(out.b64, 'base64'), b64: undefined };
      },
      async inspect(bytes, patch) {
        const type = sniffImage(bytes);
        if (!type) return { type: null };
        const out = await page.evaluate((args) => window.fitroomImageTools.inspect(args), { b64: bytes.toString('base64'), type, patch });
        return { type, ...out };
      },
      async drawStandIn(spec) {
        const { b64 } = await page.evaluate((args) => window.fitroomImageTools.drawStandIn(args), { ...spec, backdrop: STAND_IN_BACKDROP });
        return Buffer.from(b64, 'base64');
      },
      close: () => browser.close(),
    };
  } catch (err) {
    await browser.close();
    throw err;
  }
}
