import ts from 'typescript';

export type Lang = 'ts' | 'tsx' | 'js' | 'jsx' | 'css' | 'html' | 'sh' | 'tla' | 'json';

export interface Found {
  start: number;
  end: number;
  text: string;
  replace?: string;
}

const JS_DIRECTIVES = [
  /^@ts-(expect-error|ignore|nocheck|check)\b/,
  /^\/ <reference (path|types|lib)="[^"]+" \/>/,
  /^eslint-(disable|enable)(-next-line|-line)?( [\w/@-]+(, ?[\w/@-]+)*)?/,
  /^@vite-ignore\b/,
  /^[#@]__PURE__\b/,
  /^@vitest-environment [\w-]+/,
];

const SH_DIRECTIVES = [/^shellcheck (disable|source|shell)=\S+/];

function directiveIn(body: string, directives: RegExp[]): string | null {
  for (const re of directives) {
    const m = body.match(re);
    if (m) return m[0];
  }
  return null;
}

export function langOf(path: string): Lang | null {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  if (ext === 'ts' || ext === 'mts' || ext === 'cts') return 'ts';
  if (ext === 'tsx') return 'tsx';
  if (ext === 'js' || ext === 'mjs' || ext === 'cjs') return 'js';
  if (ext === 'jsx') return 'jsx';
  if (ext === 'css') return 'css';
  if (ext === 'html') return 'html';
  if (ext === 'sh') return 'sh';
  if (ext === 'tla') return 'tla';
  if (ext === 'json') return 'json';
  return null;
}

function jsBody(raw: string): string {
  return raw.startsWith('//') ? raw.slice(2).trim() : raw.slice(2, -2).trim();
}

function jsDirective(raw: string): { keep: boolean; replace?: string } {
  const body = raw.startsWith('///') ? raw.slice(2).trim() : jsBody(raw);
  const directive = directiveIn(body, JS_DIRECTIVES);
  if (!directive) return { keep: false };
  if (directive === body) return { keep: true };
  return { keep: false, replace: raw.startsWith('//') ? `// ${directive}` : `/* ${directive} */` };
}

const KINDS: Record<'ts' | 'tsx' | 'js' | 'jsx' | 'json', ts.ScriptKind> = {
  ts: ts.ScriptKind.TS,
  tsx: ts.ScriptKind.TSX,
  js: ts.ScriptKind.JS,
  jsx: ts.ScriptKind.JSX,
  json: ts.ScriptKind.JSON,
};

function sourceFile(text: string, lang: 'ts' | 'tsx' | 'js' | 'jsx' | 'json'): ts.SourceFile {
  if (lang === 'json') return ts.parseJsonText('x.json', text);
  const jsx = lang === 'js' ? ts.ScriptKind.JSX : KINDS[lang];
  return ts.createSourceFile(`x.${lang === 'js' ? 'jsx' : lang}`, text, ts.ScriptTarget.Latest, true, jsx);
}

export function syntaxErrors(text: string, lang: 'ts' | 'tsx' | 'js' | 'jsx' | 'json'): number {
  const sf = sourceFile(text, lang) as ts.SourceFile & { parseDiagnostics?: unknown[] };
  return sf.parseDiagnostics?.length ?? 0;
}

function commentsAt(text: string, pos: number): ts.CommentRange[] {
  return [...(ts.getTrailingCommentRanges(text, pos) ?? []), ...(ts.getLeadingCommentRanges(text, pos) ?? [])];
}

function tokenComments(text: string, sf: ts.SourceFile, keepDirectives: boolean): Found[] {
  const seen = new Set<number>();
  const out: Found[] = [];
  const add = (start: number, end: number, unit?: [number, number]) => {
    if (seen.has(start)) return;
    seen.add(start);
    const raw = text.slice(start, end);
    const directive = keepDirectives ? jsDirective(raw) : { keep: false };
    if (directive.keep) return;
    out.push({ start: unit?.[0] ?? start, end: unit?.[1] ?? end, text: raw, ...(directive.replace && !unit ? { replace: directive.replace } : {}) });
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxExpression(node) && !node.expression) {
      const open = node.getStart(sf);
      const ranges = commentsAt(text, open + 1);
      if (ranges.length > 0) {
        for (const r of ranges) {
          add(r.pos, r.end, [open, node.end]);
          seen.add(r.pos);
        }
        return;
      }
    }
    if (node.kind === ts.SyntaxKind.JsxText) return;
    const kids = node.getChildren(sf);
    if (kids.length === 0) {
      for (const r of commentsAt(text, node.pos)) add(r.pos, r.end);
      return;
    }
    for (const kid of kids) visit(kid);
  };
  visit(sf);
  return dedupe(out);
}

function dedupe(found: Found[]): Found[] {
  const byRange = new Map<string, Found>();
  for (const f of found) {
    const key = `${f.start}:${f.end}`;
    const prior = byRange.get(key);
    byRange.set(key, prior ? { ...prior, text: `${prior.text}\n${f.text}` } : f);
  }
  return [...byRange.values()].sort((a, b) => a.start - b.start);
}

export function jsComments(text: string, lang: 'ts' | 'tsx' | 'js' | 'jsx'): Found[] {
  return tokenComments(text, sourceFile(text, lang), true);
}

function commaExtended(text: string, node: ts.Node, sf: ts.SourceFile, siblings: readonly ts.Node[]): [number, number] {
  const start = node.getStart(sf);
  const index = siblings.indexOf(node);
  if (index < siblings.length - 1) {
    let end = node.end;
    while (/\s/.test(text[end] ?? '')) end++;
    if (text[end] === ',') end++;
    return [start, end];
  }
  if (index > 0) {
    let from = start - 1;
    while (from >= 0 && /\s/.test(text[from])) from--;
    if (text[from] === ',') return [from, node.end];
  }
  return [start, node.end];
}

export function jsonComments(text: string): Found[] {
  const sf = sourceFile(text, 'json');
  const out = tokenComments(text, sf, false);
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      for (const prop of node.properties) {
        if (ts.isPropertyAssignment(prop) && ts.isStringLiteral(prop.name) && prop.name.text.startsWith('//')) {
          const [start, end] = commaExtended(text, prop, sf, node.properties);
          out.push({ start, end, text: text.slice(prop.getStart(sf), prop.end) });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return dedupe(out);
}

const UNQUOTED_URL = /^url\([^"']/i;

export function cssComments(text: string): Found[] {
  const out: Found[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"' || c === "'") {
      i++;
      while (i < text.length && text[i] !== c && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1;
      i++;
    } else if (c === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      const end = close < 0 ? text.length : close + 2;
      out.push({ start: i, end, text: text.slice(i, end) });
      i = end;
    } else if (UNQUOTED_URL.test(text.slice(i, i + 5)) && !/[\w-]/.test(text[i - 1] ?? '')) {
      const close = text.indexOf(')', i + 4);
      i = close < 0 ? text.length : close + 1;
    } else i++;
  }
  return out;
}

export function htmlComments(text: string): Found[] {
  const out: Found[] = [];
  const re = /<!--[\s\S]*?-->|<script\b([^>]*)>([\s\S]*?)<\/script>|<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    if (m[0].startsWith('<!--')) {
      out.push({ start: at, end: at + m[0].length, text: m[0] });
      continue;
    }
    const inner = m[2] ?? m[3] ?? '';
    const offset = at + m[0].indexOf('>') + 1;
    const attrs = m[1] ?? '';
    let found: Found[];
    if (m[3] !== undefined) found = cssComments(inner);
    else if (/type\s*=\s*["']?application\/(ld\+)?json/i.test(attrs)) found = jsonComments(inner);
    else if (/\bsrc\s*=/.test(attrs) && !inner.trim()) found = [];
    else found = jsComments(inner, 'js');
    for (const f of found) out.push({ ...f, start: f.start + offset, end: f.end + offset });
  }
  return out;
}

function heredocTerminator(line: string): { word: string; dash: boolean } | null {
  const m = line.match(/<<(-?)\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\2/);
  return m ? { word: m[3], dash: m[1] === '-' } : null;
}

export function shComments(text: string): Found[] {
  const out: Found[] = [];
  let pos = 0;
  let heredoc: { word: string; dash: boolean } | null = null;
  let quote: string | null = null;
  const lines = text.split('\n');
  lines.forEach((line, n) => {
    const lineStart = pos;
    pos += line.length + 1;
    if (heredoc) {
      if ((heredoc.dash ? line.replace(/^\t+/, '') : line) === heredoc.word) heredoc = null;
      return;
    }
    if (n === 0 && line.startsWith('#!')) return;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quote) {
        if (c === '\\' && quote !== "'") i++;
        else if (c === quote) quote = null;
        continue;
      }
      if (c === '\\') {
        i++;
        continue;
      }
      if (c === "'" || c === '"' || c === '`') {
        quote = c;
        continue;
      }
      if (c === '#' && (i === 0 || /[\s;|&()]/.test(line[i - 1]))) {
        const body = line.slice(i + 1).trim();
        const directive = directiveIn(body, SH_DIRECTIVES);
        if (directive !== body) {
          out.push({ start: lineStart + i, end: lineStart + line.length, text: line.slice(i), ...(directive ? { replace: `# ${directive}` } : {}) });
        }
        break;
      }
    }
    if (!quote) heredoc = heredocTerminator(line);
  });
  return out;
}

export function tlaComments(text: string): Found[] {
  const out: Found[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      i++;
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      i++;
    } else if (c === '\\' && text[i + 1] === '*') {
      const nl = text.indexOf('\n', i);
      const end = nl < 0 ? text.length : nl;
      out.push({ start: i, end, text: text.slice(i, end) });
      i = end;
    } else if (c === '(' && text[i + 1] === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < text.length && depth > 0) {
        if (text[j] === '(' && text[j + 1] === '*') {
          depth++;
          j += 2;
        } else if (text[j] === '*' && text[j + 1] === ')') {
          depth--;
          j += 2;
        } else j++;
      }
      out.push({ start: i, end: j, text: text.slice(i, j) });
      i = j;
    } else i++;
  }
  return out;
}

export function findComments(text: string, lang: Lang): Found[] {
  switch (lang) {
    case 'ts':
    case 'tsx':
    case 'js':
    case 'jsx':
      return jsComments(text, lang);
    case 'json':
      return jsonComments(text);
    case 'css':
      return cssComments(text);
    case 'html':
      return htmlComments(text);
    case 'sh':
      return shComments(text);
    case 'tla':
      return tlaComments(text);
  }
}

const blank = (s: string) => /^[ \t\r]*$/.test(s);

export function removeComments(text: string, found: Found[]): string {
  let out = text;
  const sorted = [...found].sort((a, b) => b.start - a.start);
  for (const f of sorted) {
    const lineStart = out.lastIndexOf('\n', f.start - 1) + 1;
    const nl = out.indexOf('\n', f.end);
    const lineEnd = nl < 0 ? out.length : nl;
    const before = out.slice(lineStart, f.start);
    const after = out.slice(f.end, lineEnd);
    if (f.replace !== undefined) {
      out = out.slice(0, f.start) + f.replace + out.slice(f.end);
    } else if (blank(before) && blank(after)) {
      const cut = nl < 0 ? out.length : lineEnd + 1;
      const prevStart = out.lastIndexOf('\n', lineStart - 2) + 1;
      const prevBlank = lineStart > 0 && blank(out.slice(prevStart, lineStart - 1));
      const nextNl = out.indexOf('\n', cut);
      const nextBlank = cut < out.length && blank(out.slice(cut, nextNl < 0 ? out.length : nextNl));
      const extra = (prevBlank || lineStart === 0) && nextBlank ? (nextNl < 0 ? out.length : nextNl + 1) : cut;
      out = out.slice(0, lineStart) + out.slice(extra);
    } else if (blank(after)) {
      let from = f.start;
      while (from > lineStart && /[ \t]/.test(out[from - 1])) from--;
      out = out.slice(0, from) + out.slice(f.end);
    } else {
      let to = f.end;
      while (/[ \t]/.test(out[to] ?? '')) to++;
      const joins = /[\w$]/.test(out[f.start - 1] ?? '') && /[\w$]/.test(out[to] ?? '');
      out = out.slice(0, f.start) + (joins ? ' ' : '') + out.slice(to);
    }
  }
  return out;
}
