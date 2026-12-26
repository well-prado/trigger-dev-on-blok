#!/usr/bin/env bash
# Model-checks RunEngine.tla: the rules of a run, tried in every order of events. Needs Java 11+; downloads TLC once.
#   verify/run.sh                 the engine as it is must pass, and with any one rule taken out it must fail
#   verify/run.sh latest-snapshot the full output with that rule taken out ("none": the engine), to read the counterexample
set -euo pipefail
cd "$(dirname "$0")"
VERSION=1.8.0
JAR="${TLA2TOOLS_JAR:-${XDG_CACHE_HOME:-$HOME/.cache}/blok/tla2tools-$VERSION.jar}"
if [ ! -f "$JAR" ]; then
  mkdir -p "$(dirname "$JAR")"
  curl -fsSL -o "$JAR.part" "https://github.com/tlaplus/tlaplus/releases/download/v$VERSION/tla2tools.jar"
  mv "$JAR.part" "$JAR"
fi
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

INVARIANTS="TypeOK WaitsForSomething OwnWaits OneRunner NoRogue RestoredKnows"
PROPERTIES="StaysEnded Ends"

# tlc <rule taken out> [the one promise to check]
tlc() {
  local promises="INVARIANTS $INVARIANTS
PROPERTIES $PROPERTIES"
  if [ -n "${2:-}" ]; then case " $PROPERTIES " in *" $2 "*) promises="PROPERTY $2" ;; *) promises="INVARIANT $2" ;; esac; fi
  cat >"$WORK/$1.cfg" <<CFG
CONSTANTS
  Waitpoints = {w1, w2}
  MaxAttempts = ${MAX_ATTEMPTS:-2}
  MaxLost = 1
  Mutation = "$1"
SPECIFICATION Spec
$promises
CFG
  java -XX:+UseParallelGC -cp "$JAR" tlc2.TLC -workers auto -deadlock -noGenerateSpecTE -metadir "$WORK/$1" -config "$WORK/$1.cfg" RunEngine.tla
}

if [ $# -gt 0 ]; then tlc "$@"; exit; fi

out="$(tlc none 2>&1 || true)"
grep -q 'No error has been found' <<<"$out" || { echo "FAIL  the engine breaks a promise:"; grep -E 'violated|Error' <<<"$out"; exit 1; }
echo "ok    the engine keeps every promise ($(grep -oE '[0-9]+ distinct states found' <<<"$out" | tail -1))"

# Each rule taken out, and the promise that must break: a check never seen failing proves nothing.
RULES="drop-waits:OwnWaits carry-waits:RestoredKnows taken-snapshot:OneRunner latest-snapshot:NoRogue allowed-moves:StaysEnded
  suspend-state:WaitsForSomething waitpoint-lock:WaitsForSomething run-lock:WaitsForSomething silent-attempts:Ends"
status=0
for entry in $RULES; do
  rule="${entry%%:*}" promise="${entry##*:}"
  out="$(tlc "$rule" "$promise" 2>&1 || true)"
  if grep -qE "violated" <<<"$out"; then echo "ok    without $rule, $promise breaks"
  else echo "FAIL  without $rule, $promise still holds: the model lost its teeth"; status=1; fi
done
exit $status
