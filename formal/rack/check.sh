#!/usr/bin/env bash
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$HERE/out"
source "$HERE/../tlc.sh"
mkdir -p "$OUT"

CODE="WaitForRunEnd=TRUE IgnoreCancelledResult=TRUE ResetOnPhotoChange=TRUE RetryWhenHidden=TRUE PumpOnVisible=TRUE StopOnRefusal=TRUE"

failures=0
printf '%-26s %-40s %-18s %-18s %s\n' CASE PROPERTIES EXPECTED GOT NOTE

case_() {
  local name="$1" props="$2" expect="$3" note="$4"
  shift 4
  local cfg="$OUT/$name.cfg" log="$OUT/$name.out"
  {
    echo "SPECIFICATION Spec"
    echo "CONSTANTS"
    echo "  Pieces = {1, 2, 3}"
    echo "  MaxVersion = 1"
    echo "  MaxEdits = 2"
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
    -config "$cfg" "$HERE/RackQueue.tla" >"$log" 2>&1 || true
  local got states
  got="$(tlc_result "$log")"
  states="$(tlc_states "$log")"
  local mark=""
  if [[ "$got" != "$expect" ]]; then
    mark="  <-- UNEXPECTED, read $log"
    failures=$((failures + 1))
  fi
  printf '%-26s %-40s %-18s %-18s %s%s\n' "$name" "$props" "$expect" "$got" "$note${states:+ ($states states)}" "$mark"
}

ALL="NoSwallowedStart,CancelledNotFailed,NoStaleResult,ChargedHasPhoto,NoStall,NoHiddenFailure,RefusedNotFailed"
case_ code "$ALL" pass "the code"
case_ broken-no-wait "$ALL" NoSwallowedStart "a new try-on while a cancelled one ends" WaitForRunEnd=FALSE
case_ broken-no-ignore "$ALL" CancelledNotFailed "the result of a cancelled try-on recorded" IgnoreCancelledResult=FALSE
case_ broken-no-reset "$ALL" CancelledNotFailed "the line kept when the photo changes: its aborted try-on failed" ResetOnPhotoChange=FALSE
case_ broken-no-reset-stale NoStaleResult NoStaleResult "the line kept when the photo changes: an old photo's result shown" ResetOnPhotoChange=FALSE
case_ broken-no-hidden-retry "$ALL" NoHiddenFailure "a try-on that failed in a hidden tab counted" RetryWhenHidden=FALSE
case_ broken-no-visible-pump "$ALL" NoStall "nothing started when the tab comes back" PumpOnVisible=FALSE
case_ broken-no-paywall-stop "$ALL" RefusedNotFailed "a refused charge counted as a failed try-on" StopOnRefusal=FALSE

if ((failures > 0)); then
  echo "$failures case(s) not as expected." >&2
  exit 1
fi
echo "All cases as expected."
