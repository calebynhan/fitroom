#!/usr/bin/env bash
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$HERE/out"
source "$HERE/../tlc.sh"
mkdir -p "$OUT"

CODE="AbortOnPhotoChange=TRUE AbortCheckBeforeSend=TRUE VersionCheckBeforeShow=TRUE PartialVersionCheck=TRUE RefundWhenNothingMade=TRUE"

failures=0
printf '%-24s %-40s %-14s %-14s %s\n' CASE PROPERTIES EXPECTED GOT NOTE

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
  local workers=1
  [[ "$name" == code ]] && workers=auto
  java -XX:+UseParallelGC -cp "$JAR" tlc2.TLC -workers "$workers" -cleanup -metadir "$OUT/states-$name" \
    -config "$cfg" "$HERE/TryOnRun.tla" >"$log" 2>&1 || true
  local got states
  got="$(tlc_result "$log")"
  states="$(tlc_states "$log")"
  local mark=""
  if [[ "$got" != "$expect" ]]; then
    mark="  <-- UNEXPECTED, read $log"
    failures=$((failures + 1))
  fi
  printf '%-24s %-40s %-14s %-14s %s%s\n' "$name" "$props" "$expect" "$got" "$note${states:+ ($states states)}" "$mark"
}

ALL="NoStaleSend,NoStaleShown,ChargedHasPhoto"
case_ code "$ALL" pass "the code"
case_ broken-no-abort "$ALL" NoStaleSend "without the subscription's abort" AbortOnPhotoChange=FALSE
case_ broken-no-send-check "$ALL" NoStaleSend "without the abort checks before sending" AbortCheckBeforeSend=FALSE
case_ broken-no-show-check "$ALL" NoStaleShown "without the version check before showing" VersionCheckBeforeShow=FALSE
case_ broken-no-partial-check "$ALL" NoStaleShown "without the version check on the partial photo (F1)" PartialVersionCheck=FALSE
case_ broken-no-refund "$ALL" ChargedHasPhoto "without settle's refund" RefundWhenNothingMade=FALSE

if ((failures > 0)); then
  echo "$failures case(s) not as expected." >&2
  exit 1
fi
echo "All cases as expected."
