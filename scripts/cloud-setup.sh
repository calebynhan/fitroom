#!/bin/bash
# FitRoom: cloud environment setup script (claude.ai/code > environment > Setup script). Runs as root on Ubuntu 24.04
# before Claude Code starts; the result is cached and rebuilt when this script or the allowed domains change, or after
# about 7 days.
#   - Playwright's Chromium headless shell and WebKit, and their system libraries: `cd web && npm run verify`
#   - TLC in ~/.cache/tlaplus/, where formal/tryon/check.sh looks first: `npm run formal` (Java 21 is preinstalled)
# node_modules come from the repo's SessionStart hook (.claude/hooks/install-node-modules.sh).
# Any failure exits non-zero on purpose: a half-installed environment would otherwise be cached for a week.
set -euo pipefail

PLAYWRIGHT_VERSION=1.65.2 # = @playwright/test in web/package-lock.json: bump both together
TLC_VERSION=v1.7.4        # = TLC_VERSION and TLC_SHA256 in formal/tryon/check.sh
TLC_SHA256=936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88

export HOME="${HOME:-/root}" DEBIAN_FRONTEND=noninteractive npm_config_update_notifier=false npm_config_fund=false
CACHE="${XDG_CACHE_HOME:-$HOME/.cache}"
LOGS="$(mktemp -d)"
# Node trusts only its own CA list: give it the proxy's bundle (or the system's) in case the proxy re-signs TLS
for ca in /root/.ccr/ca-bundle.crt /etc/ssl/certs/ca-certificates.crt; do
  if [ -f "$ca" ]; then export NODE_EXTRA_CA_CERTS="$ca"; break; fi
done
step() { echo "[setup +${SECONDS}s] $*"; }
pw() { npx --yes "playwright@$PLAYWRIGHT_VERSION" "$@"; }

step "Playwright $PLAYWRIGHT_VERSION CLI"
pw --version # fetched once here, so the two runs below share npx's cache instead of racing to fill it

step "browsers, in the background: Chromium headless shell + WebKit (~240 MB)"
pw install --only-shell chromium webkit >"$LOGS/browsers.log" 2>&1 &
browsers=$!

step "TLC $TLC_VERSION"
jar="$CACHE/tlaplus/tla2tools-$TLC_VERSION.jar"
mkdir -p "$(dirname "$jar")"
curl -fsSL --retry 3 -o "$jar.part" "https://github.com/tlaplus/tlaplus/releases/download/$TLC_VERSION/tla2tools.jar"
echo "$TLC_SHA256  $jar.part" | sha256sum --check --quiet
mv "$jar.part" "$jar"
command -v java >/dev/null || { apt-get update -qq && apt-get install -y -qq --no-install-recommends openjdk-21-jre-headless >/dev/null; }

step "system libraries for Chromium and WebKit"
apt-get update -qq || echo "warning: apt-get update had errors (an extra apt source not allowed?); going on with what it got"
# not --with-deps: that gives up when apt-get update reports any error, so ask Playwright what is missing instead
missing="$(pw install-deps --dry-run chromium webkit 2>/dev/null | awk '/^  [^ ]+$/ {print $1}')" || true
if [ -n "$missing" ]; then
  # shellcheck disable=SC2086 # one argument per package
  apt-get install -y -qq --no-install-recommends $missing >/dev/null
fi
pw install-deps --dry-run chromium webkit # "All system dependencies are installed.", else it exits 1

step "waiting for the browsers"
if ! wait "$browsers"; then
  cat "$LOGS/browsers.log"
  echo "Browser download failed: are cdn.playwright.dev and playwright.download.prss.microsoft.com allowed?" >&2
  exit 1
fi
grep -E "downloaded to|is already installed" "$LOGS/browsers.log" || tail -n 5 "$LOGS/browsers.log"

step "done"
# the cloud image sets PLAYWRIGHT_BROWSERS_PATH (/opt/pw-browsers): list where the browsers actually went
ls "${PLAYWRIGHT_BROWSERS_PATH:-$CACHE/ms-playwright}" "$CACHE/tlaplus"
java -version 2>&1 | head -n 1
