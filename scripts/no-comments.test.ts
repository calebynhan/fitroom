import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { codeFiles, python, scanFiles } from './no-comments/repo.ts';
import { findComments, removeComments, syntaxErrors, type Found, type Lang } from './no-comments/scan.ts';

const texts = (text: string, lang: Lang) => findComments(text, lang).map((f) => f.text);
const fixed = (text: string, lang: Lang) => removeComments(text, findComments(text, lang));

function pyFound(source: string): Found[] {
  const dir = mkdtempSync(join(tmpdir(), 'no-comments-'));
  const file = join(dir, 'x.py');
  writeFileSync(file, source);
  const r = python('find', [file], dir)[file];
  if (!Array.isArray(r)) throw new Error(r.error);
  return r;
}

describe('the repository', () => {
  it('has no code comments (npm run no-comments lists them; -- --fix removes them)', () => {
    const files = codeFiles();
    expect(files.length).toBeGreaterThan(100);
    const dirty = scanFiles(files)
      .filter((r) => r.found.length > 0 || r.error)
      .map((r) => `${r.path}: ${r.error ?? r.found.map((f) => f.text.split('\n')[0]).join(' | ')}`);
    expect(dirty).toEqual([]);
  });
});

describe('TypeScript and JavaScript', () => {
  it('finds line, block and doc comments, never comment-like text in strings, regexes or templates', () => {
    const src = [
      '/** doc */',
      "const url = 'https://example.com/a//b'; // trailing",
      'const re = /\\/\\/ not a comment/;',
      'const t = `${"/*"} // still a string`;',
      'f(a, /* inline */ b);',
      '',
    ].join('\n');
    expect(texts(src, 'ts')).toEqual(['/** doc */', '// trailing', '/* inline */']);
    expect(fixed(src, 'ts')).toBe(
      ["const url = 'https://example.com/a//b';", 'const re = /\\/\\/ not a comment/;', 'const t = `${"/*"} // still a string`;', 'f(a, b);', ''].join('\n'),
    );
  });

  it('reads JSX text as text, and removes a {/* comment */} child whole', () => {
    const src = ['const v = (', '  <p>', '    // shown on the page', '    {/* hidden */}', '    <b>x</b>', '  </p>', ');', ''].join('\n');
    expect(texts(src, 'tsx')).toEqual(['/* hidden */']);
    const out = fixed(src, 'tsx');
    expect(out).toBe(['const v = (', '  <p>', '    // shown on the page', '    <b>x</b>', '  </p>', ');', ''].join('\n'));
    expect(syntaxErrors(out, 'tsx')).toBe(0);
  });

  it('keeps tool directives, and keeps only the directive when a reason follows it', () => {
    const src = ['// @ts-expect-error', 'a();', '// @ts-expect-error the API is untyped', 'b();', 'import(/* @vite-ignore */ u);', '#!/usr/bin/env node'].join('\n');
    const found = findComments(src, 'ts');
    expect(found.map((f) => f.text)).toEqual(['// @ts-expect-error the API is untyped']);
    expect(removeComments(src, found)).toContain('// @ts-expect-error\nb();');
  });

  it('skips a shebang and finds a comment at the very end of the file', () => {
    expect(texts('#!/usr/bin/env node\nrun();\n// end', 'js')).toEqual(['// end']);
  });
});

describe('JSON', () => {
  it('finds "//" keys and removes them with their comma, leaving valid JSON', () => {
    const src = '{\n  "//": "why",\n  "a": 1,\n  "b": { "x": 2, "// note": "y" }\n}\n';
    expect(findComments(src, 'json')).toHaveLength(2);
    const out = fixed(src, 'json');
    expect(JSON.parse(out)).toEqual({ a: 1, b: { x: 2 } });
  });
});

describe('CSS', () => {
  it('finds /* */ comments, not text in strings', () => {
    const src = '/* head */\na { content: "/* no */"; } /* tail */\n';
    expect(texts(src, 'css')).toEqual(['/* head */', '/* tail */']);
    expect(fixed(src, 'css')).toBe('a { content: "/* no */"; }\n');
  });

  it('reads /* inside an unquoted url() as part of the address', () => {
    const src = 'a { background: url(https://x.test/*.png); }\nb { color: red; } /* tail */\n';
    expect(texts(src, 'css')).toEqual(['/* tail */']);
    expect(fixed(src, 'css')).toBe('a { background: url(https://x.test/*.png); }\nb { color: red; }\n');
  });
});

describe('HTML', () => {
  it('finds <!-- --> and comments inside <script> and <style>, not in JSON-LD values', () => {
    const src = [
      '<!-- page -->',
      '<style>/* s */ p { color: red; }</style>',
      '<script>',
      '  // js',
      '  run("//keep");',
      '</script>',
      '<script type="application/ld+json">{"url":"https://x/y"}</script>',
      '',
    ].join('\n');
    expect(texts(src, 'html')).toEqual(['<!-- page -->', '/* s */', '// js']);
    expect(fixed(src, 'html')).toBe(
      ['<style>p { color: red; }</style>', '<script>', '  run("//keep");', '</script>', '<script type="application/ld+json">{"url":"https://x/y"}</script>', ''].join('\n'),
    );
  });
});

describe('shell', () => {
  it('finds # comments, not $#, ${#x}, ${x#y}, quoted #, heredoc bodies or the shebang', () => {
    const src = [
      '#!/usr/bin/env bash',
      '# top',
      'echo "$# ${#x} ${y#z} \'#\' \\#" # trailing',
      "cat <<'EOF'",
      '# heredoc text',
      'EOF',
      '# shellcheck disable=SC2086',
      'x=1 # shellcheck disable=SC2086 # why',
      '',
    ].join('\n');
    expect(texts(src, 'sh')).toEqual(['# top', '# trailing', '# shellcheck disable=SC2086 # why']);
    expect(fixed(src, 'sh')).toBe(
      ['#!/usr/bin/env bash', 'echo "$# ${#x} ${y#z} \'#\' \\#"', "cat <<'EOF'", '# heredoc text', 'EOF', '# shellcheck disable=SC2086', 'x=1 # shellcheck disable=SC2086', ''].join(
        '\n',
      ),
    );
  });
});

describe('TLA+', () => {
  it('finds \\* line comments and nested (* *) blocks, not text in strings', () => {
    const src = '---- MODULE M ----\n\\* line\nA == "\\* no" (* outer (* inner *) *)\n====\n';
    expect(texts(src, 'tla')).toEqual(['\\* line', '(* outer (* inner *) *)']);
    expect(fixed(src, 'tla')).toBe('---- MODULE M ----\nA == "\\* no"\n====\n');
  });
});

describe('Python', () => {
  it('finds # comments and docstrings, not # in strings, the shebang or the coding line', () => {
    const src = [
      '#!/usr/bin/env python3',
      '# -*- coding: utf-8 -*-',
      '"""Module docstring."""',
      'import os  # noqa: F401',
      'import sys  # noqa: F401  (reason)',
      'X = "# not a comment"',
      'def f():',
      '    """Only a docstring."""',
      'def g():',
      "    '''Doc.'''",
      '    return 1  # why',
      '',
    ].join('\n');
    const found = pyFound(src);
    expect(found.map((f) => f.text)).toEqual(['Module docstring.', '# noqa: F401  (reason)', 'Only a docstring.', 'Doc.', '# why']);
    const out = removeComments(src, found);
    expect(out).toBe(
      ['#!/usr/bin/env python3', '# -*- coding: utf-8 -*-', 'import os  # noqa: F401', 'import sys  # noqa: F401', 'X = "# not a comment"', 'def f():', '    pass', 'def g():', '    return 1', ''].join('\n'),
    );
  });

  it('keeps two directives on one line, and a noqa code written without a space', () => {
    const src = ['import a  # type: ignore  # noqa: F401', 'import b  # noqa:E402', 'import c  # noqa:E402  (reason)', ''].join('\n');
    const found = pyFound(src);
    expect(found.map((f) => f.text)).toEqual(['# noqa:E402  (reason)']);
    expect(removeComments(src, found)).toBe(['import a  # type: ignore  # noqa: F401', 'import b  # noqa:E402', 'import c  # noqa:E402', ''].join('\n'));
  });

  it('counts columns in characters after non-ASCII text', () => {
    const src = 'NAME = "café ☕"  # trailing\n';
    const found = pyFound(src);
    expect(removeComments(src, found)).toBe('NAME = "café ☕"\n');
  });
});
