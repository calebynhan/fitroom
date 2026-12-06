import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { codeFiles, lineCol, python, ROOT, scanFiles } from './no-comments/repo.ts';
import { langOf, removeComments, syntaxErrors } from './no-comments/scan.ts';

const { values, positionals } = parseArgs({ options: { fix: { type: 'boolean', default: false }, summary: { type: 'boolean', default: false } }, allowPositionals: true });
const files = positionals.length > 0 ? positionals : codeFiles();
const results = scanFiles(files);
const errors = results.filter((r) => r.error);
for (const r of errors) console.error(`${r.path}: cannot scan: ${r.error}`);
const dirty = results.filter((r) => r.found.length > 0);
const total = dirty.reduce((n, r) => n + r.found.length, 0);

if (values.fix) {
  const broken: string[] = [];
  for (const r of dirty) {
    const file = join(ROOT, r.path);
    const before = readFileSync(file, 'utf8');
    const after = removeComments(before, r.found);
    const lang = langOf(r.path);
    if (lang === 'ts' || lang === 'tsx' || lang === 'js' || lang === 'jsx' || lang === 'json') {
      if (syntaxErrors(after, lang) > syntaxErrors(before, lang)) {
        broken.push(r.path);
        continue;
      }
    }
    writeFileSync(file, after);
    if (r.path.endsWith('.py')) {
      const parsed = python('parse', [r.path])[r.path];
      if (!Array.isArray(parsed)) {
        writeFileSync(file, before);
        broken.push(`${r.path} (${parsed.error})`);
      }
    }
  }
  const left = scanFiles(dirty.map((r) => r.path)).filter((r) => r.found.length > 0);
  console.log(`removed comments from ${dirty.length - broken.length} files`);
  for (const b of broken) console.error(`not changed (it would not parse): ${b}`);
  for (const r of left) console.error(`still has comments: ${r.path} (${r.found.length})`);
  process.exit(broken.length > 0 || left.length > 0 || errors.length > 0 ? 1 : 0);
}

if (values.summary) {
  for (const r of dirty.sort((a, b) => b.found.length - a.found.length)) console.log(`${String(r.found.length).padStart(5)}  ${r.path}`);
} else {
  for (const r of dirty) {
    const text = readFileSync(join(ROOT, r.path), 'utf8');
    for (const f of r.found) console.log(`${r.path}:${lineCol(text, f.start)}  ${f.text.split('\n')[0].slice(0, 100)}`);
  }
}
console.log(total === 0 && errors.length === 0 ? `no code comments in ${files.length} files` : `${total} code comments in ${dirty.length} of ${files.length} files: remove them (npm run no-comments -- --fix)`);
process.exit(total === 0 && errors.length === 0 ? 0 : 1);
