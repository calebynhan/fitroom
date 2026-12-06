#!/usr/bin/env bash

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
