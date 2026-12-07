#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { RACK_JOURNEY } from './lib/rack-journey.mjs';
import { screenWords } from './lib/words.mjs';

const DESIGN_DIR = fileURLToPath(new URL('../../docs/design/rack/', import.meta.url));
const OUT = fileURLToPath(new URL('./fixtures/rack-design.json', import.meta.url));
const ARTIFACT = 'https://claude.ai/artifact/EMYNmk75qysd73H3gqjite';
const BOARDS = { phone: { file: 'Main.dc.html', viewport: { width: 390, height: 844 } }, desktop: { file: 'Desktop.dc.html', viewport: { width: 1440, height: 1000 } } };
const DATA_HOLES = ['b.name', 'brandName', 'c.name', 'c.price', 'p.name', 'p.sub', 'c.size', 'dv.name', 'dv.sub', 'z.z', 'dv.h1', 'dv.h2', 'ca.name', 'cb.name', 'ca.size', 'cb.size', 'ca.price', 'cb.price', 'k.name', 'b.sub', 'keptTotal'];

function split(file) {
  const markup = file.split('<x-dc>')[1].split('</x-dc>')[0].replace(/<helmet>[\s\S]*?<\/helmet>/, '').replace(/<script[\s\S]*$/, '');
  const script = /<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/.exec(file)?.[1];
  if (!script) throw new Error('no prototype script in the design file');
  return { markup, script };
}

function inPage({ markup, script, pieces, body, dataHoles }) {
  const HOLE = /\{\{\s*([A-Za-z_][\w.]*)\s*\}\}/g;
  const DATA = new Set(dataHoles);
  const html = markup
    .replace(/<sc-if\b([^>]*)>/g, '<template data-k="if"$1>')
    .replace(/<\/sc-if>/g, '</template>')
    .replace(/<sc-for\b([^>]*)>/g, '<template data-k="for"$1>')
    .replace(/<\/sc-for>/g, '</template>');
  const template = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body;
  const get = (scope, path) => path.split('.').reduce((v, k, i) => (i === 0 ? scope[k] : v == null ? undefined : v[k]), undefined);
  const holeOf = (text) => /\{\{\s*([A-Za-z_][\w.]*)\s*\}\}/.exec(text ?? '')?.[1];
  const fill = (text, scope) => text.replace(HOLE, (_, p) => {
    const v = get(scope, p);
    return v == null || typeof v === 'function' || typeof v === 'object' ? '' : String(v);
  });
  function draw(node, scope, out) {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        let last = 0;
        const text = child.textContent;
        for (const m of text.matchAll(HOLE)) {
          out.append(text.slice(last, m.index));
          const v = get(scope, m[1]);
          const shown = v == null || typeof v === 'function' || typeof v === 'object' ? '' : String(v);
          if (DATA.has(m[1])) {
            const span = document.createElement('span');
            span.setAttribute('data-catalog', '');
            span.textContent = shown;
            out.append(span);
          } else out.append(shown);
          last = m.index + m[0].length;
        }
        out.append(text.slice(last));
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      if (child.tagName === 'TEMPLATE' && child.dataset.k === 'if') {
        if (get(scope, holeOf(child.getAttribute('value')))) draw(child.content, scope, out);
        continue;
      }
      if (child.tagName === 'TEMPLATE' && child.dataset.k === 'for') {
        const list = get(scope, holeOf(child.getAttribute('list'))) ?? [];
        for (const item of list) {
          const inner = Object.create(scope);
          inner[child.getAttribute('as')] = item;
          draw(child.content, inner, out);
        }
        continue;
      }
      const el = document.importNode(child, false);
      for (const attr of [...el.attributes]) {
        if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
        else if (attr.value.includes('{{')) el.setAttribute(attr.name, fill(attr.value, scope));
      }
      draw(child, scope, el);
      out.append(el);
    }
  }
  class DCLogic {
    constructor() {
      this.props = {};
      this.state = null;
    }
    setState(o) {
      this.state = Object.assign({}, this.state || {}, o);
    }
  }
  const Component = new Function('DCLogic', `${script}\nreturn Component;`)(DCLogic);
  const c = new Component();
  c.props = { start: 'brand', preset: 'none', speed: 4, scenario: 'Everything works' };
  const vals = () => c.renderVals();
  const measure = () => {
    document.body.replaceChildren();
    draw(template, vals(), document.body);
    return window.screenWords(null);
  };
  const screens = {};
  let taps = 0;
  const tap = (fn) => {
    taps += 1;
    fn();
  };
  const at = (name) => {
    if (body.includes(name)) screens[name] = measure();
  };
  at('stores');
  tap(vals().brands.find((b) => b.name === 'UNIQLO').open);
  for (const name of pieces) tap(vals().browse.find((x) => x.name === name).add);
  at('store');
  tap(vals().onward);
  at('you');
  tap(vals().addPhoto);
  tap(() => vals().setH({ target: { value: '178' } }));
  tap(() => vals().setW({ target: { value: '72' } }));
  tap(vals().start);
  const tapsToFirstPhoto = taps;
  while (c.state.run.fin.length < 1) c.tick();
  at('wall-running');
  while (vals().running) c.tick();
  at('wall-done');
  vals().wall[0].open();
  at('piece');
  vals().dv.keep();
  vals().goKept();
  at('kept');
  return { tapsToFirstPhoto, screens };
}

async function main() {
  const browser = await chromium.launch();
  const out = { source: { artifact: ARTIFACT, files: {} }, journey: RACK_JOURNEY, tapsToFirstPhoto: null, words: {} };
  try {
    for (const [kind, board] of Object.entries(BOARDS)) {
      const file = await readFile(`${DESIGN_DIR}${board.file}`, 'utf8');
      out.source.files[board.file] = createHash('sha256').update(file).digest('hex');
      const page = await browser.newPage({ viewport: board.viewport });
      await page.setContent('<!doctype html><html><head><style>body{margin:0;font-family:Inter,sans-serif}</style></head><body></body></html>');
      await page.addScriptTag({ content: `window.screenWords = ${screenWords.toString()};` });
      const result = await page.evaluate(inPage, { ...split(file), pieces: RACK_JOURNEY.pieces, body: RACK_JOURNEY.screens, dataHoles: DATA_HOLES });
      out.tapsToFirstPhoto ??= result.tapsToFirstPhoto;
      if (out.tapsToFirstPhoto !== result.tapsToFirstPhoto) throw new Error(`${kind}: ${result.tapsToFirstPhoto} taps, the phone took ${out.tapsToFirstPhoto}`);
      out.words[kind] = Object.fromEntries(Object.entries(result.screens).map(([k, v]) => [k, { count: v.count, words: v.words.join(' ') }]));
      await page.close();
    }
  } finally {
    await browser.close();
  }
  await writeFile(OUT, `${JSON.stringify(out, null, 2)}\n`);
  for (const [kind, screens] of Object.entries(out.words)) console.log(kind, Object.entries(screens).map(([k, v]) => `${k} ${v.count}`).join(', '));
  console.log(`taps to the first photo: ${out.tapsToFirstPhoto} · ${OUT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
