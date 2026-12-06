#!/bin/bash
set -euo pipefail

PLAYWRIGHT_VERSION=1.65.2
TLC_VERSION=v1.7.4
TLC_SHA256=936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88

export HOME="${HOME:-/root}" DEBIAN_FRONTEND=noninteractive npm_config_update_notifier=false npm_config_fund=false
CACHE="${XDG_CACHE_HOME:-$HOME/.cache}"
LOGS="$(mktemp -d)"
for ca in /root/.ccr/ca-bundle.crt /etc/ssl/certs/ca-certificates.crt; do
  if [ -f "$ca" ]; then export NODE_EXTRA_CA_CERTS="$ca"; break; fi
done
step() { echo "[setup +${SECONDS}s] $*"; }
pw() { npx --yes "playwright@$PLAYWRIGHT_VERSION" "$@"; }

step "Playwright $PLAYWRIGHT_VERSION CLI"
pw --version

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
missing="$(pw install-deps --dry-run chromium webkit 2>/dev/null | awk '/^  [^ ]+$/ {print $1}')" || true
if [ -n "$missing" ]; then
  # shellcheck disable=SC2086
  apt-get install -y -qq --no-install-recommends $missing >/dev/null
fi
pw install-deps --dry-run chromium webkit

step "waiting for the browsers"
if ! wait "$browsers"; then
  cat "$LOGS/browsers.log"
  echo "Browser download failed: are cdn.playwright.dev and playwright.download.prss.microsoft.com allowed?" >&2
  exit 1
fi
grep -E "downloaded to|is already installed" "$LOGS/browsers.log" || tail -n 5 "$LOGS/browsers.log"

step "done"
ls "${PLAYWRIGHT_BROWSERS_PATH:-$CACHE/ms-playwright}" "$CACHE/tlaplus"
java -version 2>&1 | head -n 1
