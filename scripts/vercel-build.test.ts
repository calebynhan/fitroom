import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');
const UNTYPED = /\?(raw|url)$/;

function ignored(): ((path: string) => boolean)[] {
  return readFileSync(join(ROOT, '.vercelignore'), 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((pattern) => {
      const re = new RegExp(`^${pattern.split('**/').map((part) => part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('(?:.*/)?')}(?:/|$)`);
      return (path: string) => re.test(path);
    });
}

function webFiles(): string[] {
  return execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'web/src'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter((f) => /\.(ts|tsx)$/.test(f));
}

function imports(file: string): string[] {
  const text = readFileSync(join(ROOT, file), 'utf8');
  return [...text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
}

function target(file: string, spec: string): string | null {
  const bare = spec.replace(/\?.*$/, '');
  if (bare.startsWith('@api/')) return join('api/_lib', bare.slice(5));
  if (bare.startsWith('.')) return relative(ROOT, resolve(ROOT, dirname(file), bare));
  return null;
}

describe('the Vercel build', () => {
  it("type-checks web/src without the files .vercelignore keeps out (only ?raw / ?url may reach them)", () => {
    const rules = ignored();
    expect(rules.some((r) => r('api/_lib/brands/fixtures/x.json'))).toBe(true);
    expect(rules.some((r) => r('api/_lib/brands/gapinc.ts'))).toBe(false);
    const bad: string[] = [];
    for (const file of webFiles()) {
      for (const spec of imports(file)) {
        const path = target(file, spec);
        if (path && rules.some((r) => r(path)) && !UNTYPED.test(spec)) bad.push(`${file}: ${spec}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
