#!/usr/bin/env bash
# SessionStart hook (.claude/settings.json): `npm ci` in the repo root and in web/ when its node_modules is missing, as in
# a fresh cloud session or a new git worktree. Does nothing when both are there (npm ci would delete and reinstall them).
# npm's output goes to stderr: a SessionStart hook's stdout becomes context for Claude, so only a one-line summary goes
# there. A failure exits 2, which shows the error without blocking the session.

cd "${CLAUDE_PROJECT_DIR:-$(dirname "$0")/../..}" || exit 0
installed=""
for dir in . web; do
  if [ ! -f "$dir/package-lock.json" ] || [ -d "$dir/node_modules" ]; then continue; fi
  echo "npm ci in $dir ..." >&2
  if ! (cd "$dir" && npm ci --no-audit --no-fund --loglevel=error) >&2; then
    echo "SessionStart: npm ci failed in $dir; run it by hand: (cd $dir && npm ci)" >&2
    exit 2
  fi
  installed="$installed $dir"
done
if [ -n "$installed" ]; then echo "SessionStart: installed node_modules with npm ci in:$installed"; fi
exit 0
