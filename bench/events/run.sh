#!/bin/sh
# The measurements of docs/adr/0002: 10 million events in Postgres, ClickHouse and BLOK's segments. Needs Docker, Bun, Cargo and 15 GB.
#   POSTGRES=postgres://<an empty database> DATA=/tmp/events bench/events/run.sh
set -eu
cd "$(dirname "$0")"
: "${POSTGRES:?a database to fill}" "${DATA:=/tmp/events}"
mkdir -p "$DATA" && chmod 777 "$DATA"
docker run -d --rm --name events-clickhouse --memory 4g -p 127.0.0.1:18123:8123 -e CLICKHOUSE_SKIP_USER_SETUP=1 -v "$DATA:/data" clickhouse/clickhouse-server:26.2
trap 'docker stop events-clickhouse >/dev/null' EXIT
ask() { docker exec -i events-clickhouse clickhouse-client --multiquery "$@"; }
until ask -q "SELECT 1" >/dev/null 2>&1; do sleep 1; done
ask < clickhouse.sql && ask < make.sql
day=1
while [ $day -le 7 ]; do # One day at a time: sorting them all takes more than 4 GB.
  ask --max_threads 2 -q "SELECT * REPLACE (toString(started_at) || 'Z' AS started_at) FROM events WHERE toDate(events.started_at) = '2026-12-0$day' ORDER BY events.started_at FORMAT TSV" > "$DATA/events$day.tsv"
  day=$((day + 1))
done
ask -q "SELECT environment_id, run_id, task, status, toString(created_at) || 'Z', toString(started_at) || 'Z', toString(finished_at) || 'Z' FROM runs FORMAT TSV" > "$DATA/runs.tsv"
ask -q "SELECT DISTINCT trace_id FROM events WHERE environment_id = 'env_0' AND cityHash64(trace_id) % 5000 = 1 LIMIT 100 FORMAT TSV" > "$DATA/traces.txt"
psql "$POSTGRES" -qf postgres.sql
for file in "$DATA"/events*.tsv; do psql "$POSTGRES" -qc "\\copy events from '$file'"; done
psql "$POSTGRES" -qc "\\copy runs from '$DATA/runs.tsv'" -c "VACUUM ANALYZE"
CLICKHOUSE=http://127.0.0.1:18123 bun ask.ts
(cd segments && cargo run --release -- "$DATA" load)
