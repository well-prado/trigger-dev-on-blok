#!/bin/sh
# Runs test files side by side, each with an account of its own: a person may make only 25 organizations.
#   TARGET=official|blok contract/all.sh [<files>]      every file but those that need the server for themselves
# Those run one at a time, each by its name: regions, supervisor, sandboxes, replay, alerts, limits and the dashboard's.
set -eu
cd "$(dirname "$0")"
: "${TARGET:?official or blok}"
export TARGET CI=1 LOGS="${LOGS:-.contract/logs-$TARGET}"
mkdir -p "$LOGS"
[ $# -gt 0 ] || set -- $(ls *.test.ts | grep -vE '^(dashboard|regions|supervisor|sandboxes|replay|limits|slack|alerts|monitoring-alerts)')
one() {
  export CONTRACT_ACCOUNT="$LOGS/$1.json"
  bun account.ts >"$LOGS/$1.log" 2>&1 && bun test --max-concurrency "${AT_ONCE:-6}" "./$1" >"$LOGS/$1.log" 2>&1 || true
  echo "$1 $(grep -E "^ *[0-9]+ (pass|fail)" "$LOGS/$1.log" | tr -s "\n " " ")"
}
if [ "${ONE:-}" ]; then one "$1"; exit; fi
# Two `trigger dev` in the example's folder stop each other, so the files that start one wait in line.
(for file in "$@"; do if grep -q "startDev\|\"example\"" "$file"; then one "$file"; fi; done) &
for file in "$@"; do grep -q "startDev\|\"example\"" "$file" || echo "$file"; done | ONE=1 xargs -r -P "${JOBS:-3}" -I{} ./all.sh {}
wait
for file in "$@"; do grep -H "^(fail)" "$LOGS/$file.log" || true; done
