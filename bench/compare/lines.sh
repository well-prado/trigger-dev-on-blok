#!/bin/sh
# Lines that are not blank, without tests, generated files and the pages. The original's source is cloned on the first run.
#   bench/compare/lines.sh
set -eu
cd "$(dirname "$0")/../.."
SRC=${SRC:-bench/compare/.out/source}
[ -d "$SRC" ] || git clone -q --depth 1 --branch v.docker.4.9.10 https://github.com/triggerdotdev/trigger.dev "$SRC"
count() { xargs -0 -r cat | grep -c '[^[:space:]]' || true; }
of() { # of <label> <folders> <find's conditions>
  label=$1 folders=$2; shift 2
  printf '%8d  %s\n' "$(find $folders -name node_modules -prune -o -type f \( "$@" \) ! -name '*.test.ts' ! -name '*.test.tsx' ! -name '*.test.json' ! -path '*/test/*' ! -path '*/tests/*' ! -path '*/__tests__/*' ! -path '*/generated/*' -print0 | count)" "$label"
}
echo "Trigger.dev 4.9.10, the server"
of "TypeScript of apps/webapp without its pages" "$SRC/apps/webapp/app" -name '*.ts'
engine=""
for name in alert-contracts cache clickhouse database emails llm-model-catalog metrics-pipeline rbac redis replication run-engine run-store schedule-engine tracing tsql webhook-engine webhook-sources; do engine="$engine $SRC/internal-packages/$name"; done
of "TypeScript of the internal packages this port also answers for" "$engine" -name '*.ts'
of "Postgres schema (Prisma)" "$SRC/internal-packages/database" -name '*.prisma'
of "Postgres migrations" "$SRC/internal-packages/database" -name '*.sql'
of "ClickHouse migrations" "$SRC/internal-packages/clickhouse" -name '*.sql'
echo "On BLOK 3"
of "TypeScript and JavaScript of the nodes, TRQL's compiler apart" nodes '(' -name '*.ts' -o -name '*.mjs' ')' ! -path '*/tsql/*' ! -name '*.d.ts'
of "TRQL's compiler, the original's own" nodes/v1/trql/lib/tsql -name '*.ts'
of "SQL, queries" queries -name '*.sql'
of "SQL, migrations and functions" migrations -name '*.sql'
of "Contracts of the nodes (JSON)" nodes -name '*.contract.json'
of "Workflows (JSON)" workflows -name '*.json'
