TLC_VERSION="v1.7.4"
TLC_URL="https://github.com/tlaplus/tlaplus/releases/download/$TLC_VERSION/tla2tools.jar"
TLC_SHA256="936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88"
TOOLS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/.tools"
JAR="$TOOLS/tla2tools-$TLC_VERSION.jar"
SHARED_JAR="${XDG_CACHE_HOME:-$HOME/.cache}/tlaplus/tla2tools-$TLC_VERSION.jar"
[[ -f "$JAR" || ! -f "$SHARED_JAR" ]] || JAR="$SHARED_JAR"

command -v java >/dev/null || { echo "Java 11+ is needed (macOS: brew install openjdk@17)." >&2; exit 2; }
mkdir -p "$TOOLS"
if [[ ! -f "$JAR" ]]; then
  echo "Downloading TLC $TLC_VERSION..."
  curl -fsSL -o "$JAR.part" "$TLC_URL"
  mv "$JAR.part" "$JAR"
fi
actual="$( (sha256sum "$JAR" 2>/dev/null || shasum -a 256 "$JAR") | cut -d' ' -f1)"
if [[ "$actual" != "$TLC_SHA256" ]]; then
  echo "TLC jar checksum mismatch: $actual (expected $TLC_SHA256). Delete $JAR and run again." >&2
  exit 2
fi

tlc_result() {
  local log="$1"
  if grep -q "Model checking completed. No error has been found." "$log"; then
    echo pass
  elif grep -q "Invariant .* is violated" "$log"; then
    grep -Eo 'Invariant [A-Za-z]+ is violated' "$log" | head -1 | cut -d' ' -f2
  else
    echo error
  fi
}

tlc_states() {
  grep -Eo '[0-9,]+ distinct states found' "$1" | tail -1 | cut -d' ' -f1 || true
}
