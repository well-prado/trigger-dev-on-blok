#!/usr/bin/env bash
# The official Trigger.dev against this server: the same calls, stores and machine, one system up at a time.
# Needs Docker with Compose, git and Bun. Free ports 8030 (official) and 8040 (this server).
#
#   bench/compare/run.sh                    the official with one process, then with one for each CPU, then this server
#   SYSTEMS="port" bench/compare/run.sh     only this server ("official-1", "official-cpus", "port")
#
# The answers go to bench/compare/.out/<system>.<round>.json, and `bun bench/compare/report.ts` makes tables of them.
# CLIENT=user@address makes the calls from another machine, reached by SSH, with Docker's command and Bun in its PATH. BENCH_HOST is
# then this machine's address for it, and the Docker socket goes along with the connection.
# ROUNDS (1) repeats it all, every other round in the opposite order, each time on new containers and empty stores. SOAK=<seconds>
# measures a steady load instead, of RATE (20) triggers per second, and writes <system>.soak.json.
# KEEP=1 leaves the last one up. RUNS (5000), DRAIN (3000), CLIENTS (32) and ENVIRONMENTS (20) set the load.
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT=$PWD
export OUT="$ROOT/bench/compare/.out"
mkdir -p "$OUT/mail"
CPUS="$(docker info --format '{{.NCPU}}')"
SYSTEMS="${SYSTEMS:-official-1 official-cpus port}"
BLOK_VERSION="$(sed -n 's/.*"blok": *"\([^"]*\)".*/\1/p' blok.json | head -1)"
export BLOK_VERSION CLICKHOUSE_SETTINGS="$ROOT/official/.src/4.9.10/hosting/docker/clickhouse"
export OFFICIAL_PROJECT=trigger-bench
[ -d contract/node_modules ] || (cd contract && bun install --frozen-lockfile)

export BENCH_HOST="${BENCH_HOST:-localhost}"
export OFFICIAL_URL="http://$BENCH_HOST:8030"
[ -z "${CLIENT:-}" ] || export OFFICIAL_ORIGIN="$OFFICIAL_URL"
port() { docker compose -f bench/compare/port.yml "$@"; }
image() {
  local context; context="$(mktemp -d)"
  (cd client && bun install --frozen-lockfile && bun run build) >"$OUT/build.log" 2>&1
  git ls-files -z --cached --others --exclude-standard -- .blok blok.json blok.lock blocks bun.lock migrations nodes package.json public queries schemas templates workflows | tar -c --null -T - | tar -x -C "$context"
  cp -R public "$context/"
  # Raised as the official's are below: they would hide what the server can do.
  (cd "$context" && bun -e 'const app = await Bun.file("blok.json").json(); for (const limit of Object.values(app.rateLimits)) limit.limit = limit.refill = 1_000_000; if (app.mcp) app.mcp.enabled = false; await Bun.write("blok.json", JSON.stringify(app));')
  (cd "$context" && bun install --frozen-lockfile --production) >>"$OUT/build.log" 2>&1
  docker build -q -t trigger-on-blok:bench --build-arg "BLOK_VERSION=$BLOK_VERSION" -f bench/compare/port.Dockerfile "$context" >/dev/null
  rm -rf "$context"
}
up() { # up <system>
  case "$1" in
    port)
      [ -d "$CLICKHOUSE_SETTINGS" ] || official/up.sh fetch
      [ -n "${BUILT:-}" ] || image
      BUILT=1
      BENCH_SECRET="$(openssl rand -hex 32)" && export BENCH_SECRET
      port --progress quiet up -d --quiet-pull objects postgres clickhouse mailbox
      local made; made="$(port exec -T objects blokctl objects keys add --data /data --json)"
      S3_KEY="$(bun -e 'console.log(JSON.parse(process.argv[1]).accessKeyId)' "$made")"
      S3_SECRET="$(bun -e 'console.log(JSON.parse(process.argv[1]).secretAccessKey)' "$made")"
      export S3_KEY S3_SECRET
      port exec -T objects blokctl objects buckets add trigger --data /data >/dev/null
      port --progress quiet up -d server
      until curl -fsS -o /dev/null http://localhost:8040/ready 2>/dev/null; do sleep 1; done ;;
    *)
      # Its limits on requests are raised, as this side's are above.
      export OFFICIAL_ALERT_SECONDS=60 OFFICIAL_API_LIMIT=1000000 OFFICIAL_API_REFILL=1000000 OFFICIAL_ENGINE_LIMIT=1000000 OFFICIAL_ENGINE_REFILL=1000000
      # Its documentation asks for ClickHouse, and not Postgres, to hold the traces in production.
      export OFFICIAL_SPANS=clickhouse_v2 OFFICIAL_CLUSTER=0 OFFICIAL_WORKERS=1
      if [ "$1" = official-cpus ]; then export OFFICIAL_CLUSTER=1 OFFICIAL_WORKERS="$CPUS"; fi
      official/up.sh up >"$OUT/up.log" 2>&1 || { tail -40 "$OUT/up.log" >&2; return 1; }
      docker stop trigger-bench-supervisor-1 >/dev/null ;; # The bench is the supervisor, on both sides.
  esac
}
down() { port down -v --remove-orphans >/dev/null 2>&1 || true; official/up.sh reset >/dev/null 2>&1 || true; }
measure() { # measure <system>
  if [ -z "${CLIENT:-}" ]; then (cd contract && bun measure.ts "$OUT/$1.json"); return; fi
  local folder=trigger-bench socket=/tmp/trigger-bench.sock settings
  tar -c contract | ssh "$CLIENT" "rm -rf $folder $socket && mkdir $folder && tar -x -C $folder"
  settings="$(env | grep -E '^(TARGET|BLOK_[A-Z]+|OFFICIAL_[A-Z_]+|RUNS|DRAIN|CLIENTS|REST|ENVIRONMENTS|SOAK|RATE)=' | sed "s/=\(.*\)/='\1'/" | tr '\n' ' ')"
  # shellcheck disable=SC2029 # The settings are this side's.
  ssh -R "$socket:/var/run/docker.sock" "$CLIENT" "cd $folder/contract && env $settings DOCKER_HOST=unix://$socket bun measure.ts ../answers.json"
  # shellcheck disable=SC2029
  ssh "$CLIENT" "cat $folder/answers.json" >"$OUT/$1.json"
}
export BENCH_SECRET=- S3_KEY='' S3_SECRET=''
[ -n "${KEEP:-}" ] || trap down EXIT

for round in $(seq "${ROUNDS:-1}"); do
  order="$SYSTEMS"
  [ $((round % 2)) = 1 ] || order="$(echo "$SYSTEMS" | tr ' ' '\n' | tac | tr '\n' ' ')"
  [ -z "${SOAK:-}" ] || round=soak
  for system in $order; do
    down
    echo "== $system, round $round, $(date -u +%H:%M)"
    rm -f "$OUT"/mail/*
    up "$system"
    if [ "$system" = port ]; then
      export TARGET=blok BLOK_URL="http://$BENCH_HOST:8040" BLOK_OUTBOX="$OUT/mail" BLOK_CONTAINER=trigger-port-server-1 BLOK_DB="postgres://postgres:bench-only@postgres/trigger?sslmode=disable"
    else
      export TARGET=official OFFICIAL_CONTAINER=trigger-bench-webapp-1 OFFICIAL_DATABASE_CONTAINER=trigger-bench-postgres-1
    fi
    (cd contract && bun account.ts)
    measure "$system.$round"
  done
done
bun bench/compare/report.ts
