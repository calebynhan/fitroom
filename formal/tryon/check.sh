#!/usr/bin/env bash
# Model-checks the try-on run (formal/tryon/TryOnRun.tla) with TLC: the code as it is (one run per property), the fix
# for finding F1, and one broken variant per guard, each of which must fail (a check never seen failing proves nothing).
# Usage (repo root): npm run formal     Needs Java 11+; downloads TLC once into formal/.tools/ (gitignored).
# Output, counterexamples included: formal/tryon/out/<case>.out (gitignored).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
TOOLS="$HERE/../.tools"
OUT="$HERE/out"
TLC_VERSION="v1.7.4" # the last stable release (Aug 2024); v1.8.0 is a rolling pre-release whose jar changes
TLC_URL="https://github.com/tlaplus/tlaplus/releases/download/$TLC_VERSION/tla2tools.jar"
TLC_SHA256="936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88" # tla2tools.jar of v1.7.4
JAR="$TOOLS/tla2tools-$TLC_VERSION.jar"

command -v java >/dev/null || { echo "Java 11+ is needed (macOS: brew install openjdk@17)." >&2; exit 2; }
mkdir -p "$TOOLS" "$OUT"
if [[ ! -f "$JAR" ]]; then
  echo "Downloading TLC $TLC_VERSION..."
  curl -fsSL -o "$JAR.part" "$TLC_URL"
  mv "$JAR.part" "$JAR"
fi
actual="$(shasum -a 256 "$JAR" | cut -d' ' -f1)"
if [[ -z "$TLC_SHA256" ]]; then
  echo "warning: TLC_SHA256 is not pinned in check.sh; this jar is $actual" >&2
elif [[ "$actual" != "$TLC_SHA256" ]]; then
  echo "TLC jar checksum mismatch: $actual (expected $TLC_SHA256). Delete $JAR and run again." >&2
  exit 2
fi

# The code today. Each case below changes some of these.
CODE="AbortOnPhotoChange=TRUE AbortCheckBeforeSend=TRUE VersionCheckBeforeShow=TRUE PartialVersionCheck=FALSE RefundWhenNothingMade=TRUE"

failures=0
printf '%-22s %-40s %-14s %-14s %s\n' CASE PROPERTIES EXPECTED GOT NOTE

# case_ <name> <properties, comma-separated> <expected: pass, or the property that must be violated> <note> [Guard=VALUE ...]
case_() {
  local name="$1" props="$2" expect="$3" note="$4"
  shift 4
  local cfg="$OUT/$name.cfg" log="$OUT/$name.out"
  {
    echo "SPECIFICATION Spec"
    echo "CONSTANTS"
    echo "  MaxVersion = 2"
    echo "  Garments = 2"
    local kv over value
    for kv in $CODE; do
      value="${kv#*=}"
      for over in "$@"; do [[ "${over%%=*}" == "${kv%%=*}" ]] && value="${over#*=}"; done
      echo "  ${kv%%=*} = $value"
    done
    echo "INVARIANT TypeOK"
    local prop
    for prop in ${props//,/ }; do echo "INVARIANT $prop"; done
    echo "CHECK_DEADLOCK FALSE"
  } >"$cfg"
  java -XX:+UseParallelGC -cp "$JAR" tlc2.TLC -workers auto -cleanup -metadir "$OUT/states-$name" \
    -config "$cfg" "$HERE/TryOnRun.tla" >"$log" 2>&1 || true
  local got
  if grep -q "Model checking completed. No error has been found." "$log"; then
    got=pass
  elif grep -q "Invariant .* is violated" "$log"; then
    got="$(grep -Eo 'Invariant [A-Za-z]+ is violated' "$log" | head -1 | cut -d' ' -f2)"
  else
    got=error # a parse error, out of memory...: read the log
  fi
  local states
  states="$(grep -Eo '[0-9,]+ distinct states found' "$log" | tail -1 | cut -d' ' -f1 || true)"
  local mark=""
  if [[ "$got" != "$expect" ]]; then
    mark="  <-- UNEXPECTED, read $log"
    failures=$((failures + 1))
  fi
  printf '%-22s %-40s %-14s %-14s %s%s\n' "$name" "$props" "$expect" "$got" "$note${states:+ ($states states)}" "$mark"
}

ALL="NoStaleSend,NoStaleShown,ChargedHasPhoto"
# The code as it is: F1 breaks NoStaleShown, so it gets its own run and the other two share one.
case_ code NoStaleSend,ChargedHasPhoto pass "the code"
case_ code-F1 NoStaleShown NoStaleShown "the code: finding F1, a partial photo after a photo change"
# The fix for F1 (the version check on the partial-photo path too): every property holds.
case_ fix-F1 "$ALL" pass "the code with F1 fixed" PartialVersionCheck=TRUE
# Broken variants (F1 fixed, one guard removed): each must break the property its guard keeps.
case_ broken-no-abort "$ALL" NoStaleSend "without the subscription's abort" PartialVersionCheck=TRUE AbortOnPhotoChange=FALSE
case_ broken-no-send-check "$ALL" NoStaleSend "without the abort checks before sending" PartialVersionCheck=TRUE AbortCheckBeforeSend=FALSE
case_ broken-no-show-check "$ALL" NoStaleShown "without the version check before showing" PartialVersionCheck=TRUE VersionCheckBeforeShow=FALSE
case_ broken-no-refund "$ALL" ChargedHasPhoto "without settle's refund" PartialVersionCheck=TRUE RefundWhenNothingMade=FALSE

if ((failures > 0)); then
  echo "$failures case(s) not as expected." >&2
  exit 1
fi
echo "All cases as expected."
