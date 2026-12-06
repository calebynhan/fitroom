import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findComments, langOf, type Found } from './scan.ts';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HELPER = join(dirname(fileURLToPath(import.meta.url)), 'python.py');
const EXCLUDED = [/(^|\/)fixtures\//, /(^|\/)node_modules\//, /(^|\/)evidence\//];

export interface FileFindings {
  path: string;
  found: Found[];
  error?: string;
}

export function codeFiles(root = ROOT): string[] {
  const listed = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  return listed
    .split('\0')
    .filter(Boolean)
    .filter((p) => !EXCLUDED.some((re) => re.test(p)))
    .filter((p) => p.endsWith('.py') || langOf(p) !== null)
    .sort();
}

export function python(mode: 'find' | 'parse', paths: string[], root = ROOT): Record<string, Found[] | { error: string }> {
  if (paths.length === 0) return {};
  const out = execFileSync('python3', ['-I', HELPER, mode], { cwd: root, input: JSON.stringify(paths), encoding: 'utf8', maxBuffer: 64 << 20 });
  return JSON.parse(out) as Record<string, Found[] | { error: string }>;
}

export function scanFiles(paths: string[], root = ROOT): FileFindings[] {
  const py = python('find', paths.filter((p) => p.endsWith('.py')), root);
  return paths.map((path) => {
    if (path.endsWith('.py')) {
      const r = py[path];
      return Array.isArray(r) ? { path, found: r } : { path, found: [], error: r?.error ?? 'not scanned' };
    }
    const text = readFileSync(join(root, path), 'utf8');
    return { path, found: findComments(text, langOf(path)!) };
  });
}

export function lineCol(text: string, offset: number): string {
  const before = text.slice(0, offset);
  const line = before.split('\n').length;
  return `${line}:${offset - before.lastIndexOf('\n')}`;
}
