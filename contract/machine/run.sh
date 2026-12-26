#!/usr/bin/env bash
# trigger-on-blok on a clean Ubuntu 24.04 machine (ARM64 or x86-64): installs what is missing, starts the server, deploys the
# example with the official CLI and runs the 20 tests of the official SDK in BLOK Cloud's sandboxes.
#
#   sudo env PUBLIC_IP=203.0.113.7 SANDBOX_CLOUD=https://<panel> SANDBOX_TEAM=team_... SANDBOX_TOKEN=... bash run.sh
#
# Beside this file it needs the code: `git bundle create trigger-on-blok.bundle HEAD <branch>`. Safe to run again: it starts with a new database.
#
# IMPORTANT: the server runs as in development, with its panel open. Let port 3000 in ONLY from the machine's own public IP.
#
# Others: DB_PORT, BLOK_VERSION (v3.0.0-beta.38 is the first that works), BLOKCTL (a binary to use instead), PORT, WORK, TESTS.
set -euo pipefail
: "${PUBLIC_IP:?}" "${SANDBOX_CLOUD:?}" "${SANDBOX_TEAM:?}" "${SANDBOX_TOKEN:?}"
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=${WORK:-/opt/trigger-on-blok}
PORT=${PORT:-3000}
TESTS=${TESTS:-runs.test.ts}
BLOK_VERSION=${BLOK_VERSION:-v3.0.0-beta.38}
BUN_VERSION=1.4.5
NODE_VERSION=22.12.0
DB_PORT=${DB_PORT:-5499}
DB=postgres://postgres@127.0.0.1:$DB_PORT/trigger_dev
APP=$WORK/app
URL=http://$PUBLIC_IP:$PORT
case $(uname -m) in
  aarch64) BUN_ARCH=aarch64 NODE_ARCH=arm64 PLATFORM=linux/arm64 ;;
  x86_64) BUN_ARCH=x64 NODE_ARCH=x64 PLATFORM=linux/amd64 ;;
  *) echo "no build for $(uname -m)" >&2; exit 1 ;;
esac
say() { printf '\n== %s  %s\n' "$(date -u +%H:%M:%S)" "$*"; }
mkdir -p "$WORK/bin" "$WORK/logs"
export PATH=$WORK/bin:$WORK/node/bin:$PATH

say "Installing what is missing"
export DEBIAN_FRONTEND=noninteractive
if ! command -v docker >/dev/null; then
  # Docker would otherwise drop what other bridges forward, and the sandboxes with it.
  mkdir -p /etc/docker
  [ -e /etc/docker/daemon.json ] || echo '{ "ip-forward-no-drop": true }' > /etc/docker/daemon.json
fi
apt-get update -qq
apt-get install -y -qq --no-install-recommends ca-certificates curl git unzip xz-utils postgresql docker.io docker-buildx >/dev/null
if ! [ -x "$WORK/bin/bun" ]; then
  curl -fsSL -o "$WORK/bun.zip" "https://github.com/oven-sh/bun/releases/download/bun-v$BUN_VERSION/bun-linux-$BUN_ARCH.zip"
  unzip -qoj "$WORK/bun.zip" -d "$WORK/bin" && chmod +x "$WORK/bin/bun"
fi
if ! [ -x "$WORK/node/bin/node" ]; then
  mkdir -p "$WORK/node"
  curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-$NODE_ARCH.tar.xz" | tar -xJ --strip-components=1 -C "$WORK/node"
fi
if [ -n "${BLOKCTL:-}" ]; then
  install -m755 "$BLOKCTL" "$WORK/bin/blokctl.new" && mv "$WORK/bin/blokctl.new" "$WORK/bin/blokctl"
else
  asset=https://github.com/well-prado/blok/releases/download/$BLOK_VERSION/blokctl-$(uname -m)-unknown-linux-gnu
  curl -fsSL -o "$WORK/bin/blokctl.new" "$asset" && chmod +x "$WORK/bin/blokctl.new" && mv "$WORK/bin/blokctl.new" "$WORK/bin/blokctl"
fi
blokctl --version
docker info >/dev/null 2>&1 || systemctl start docker

say "Starting Postgres on 127.0.0.1:$DB_PORT"
PG=$(ls -d /usr/lib/postgresql/*/bin | tail -1)
if ! [ -d "$WORK/pg" ]; then
  install -d -o postgres "$WORK/pg"
  runuser -u postgres -- "$PG/initdb" -D "$WORK/pg" -A trust -E UTF8 --locale=C.UTF-8 >/dev/null
fi
if ! "$PG/pg_isready" -q -h 127.0.0.1 -p $DB_PORT; then
  runuser -u postgres -- "$PG/pg_ctl" -D "$WORK/pg" -w -o "-p $DB_PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c max_connections=200" -l "$WORK/pg/log" start >/dev/null
fi

say "Unpacking and installing trigger-on-blok"
if [ -f "$WORK/server.pid" ]; then
  # Its workers write in $APP until the last of them is gone.
  group=$(cat "$WORK/server.pid")
  kill -TERM -- "-$group" 2>/dev/null || true
  for _ in $(seq 30); do kill -0 -- "-$group" 2>/dev/null || break; sleep 1; done
  kill -KILL -- "-$group" 2>/dev/null || true
  rm -f "$WORK/server.pid"
fi
rm -rf "$APP"
git clone -q "$HERE/trigger-on-blok.bundle" "$APP"
git -C "$APP" log --oneline -1
(cd "$APP/client" && bun install --frozen-lockfile >/dev/null)
(cd "$APP/contract" && bun install --frozen-lockfile >/dev/null)

say "Starting the server on $URL"
cd "$APP"
"$PG/psql" -q -h 127.0.0.1 -p "$DB_PORT" -U postgres -c 'DROP DATABASE IF EXISTS trigger_dev WITH (FORCE)' -c 'CREATE DATABASE trigger_dev' 2>/dev/null
blokctl connection add secret --name token-key --field "secret=$(openssl rand -hex 32)" >/dev/null
blokctl connection add http --name sandbox-cloud --field "authorization=Bearer $SANDBOX_TOKEN" >/dev/null
env -u SANDBOX_TOKEN BLOK_PUBLIC_APP_URL="$URL" SANDBOX_CLOUD="$SANDBOX_CLOUD" SANDBOX_TEAM="$SANDBOX_TEAM" DEPLOY_IMAGE_PLATFORM=$PLATFORM \
  setsid nohup blokctl dev --port "$PORT" --host 0.0.0.0 --workers --db $DB > "$WORK/logs/server.log" 2>&1 &
echo $! > "$WORK/server.pid"
for _ in $(seq 120); do curl -sf "http://127.0.0.1:$PORT/ready" >/dev/null && break; kill -0 "$(cat "$WORK/server.pid")" 2>/dev/null || break; sleep 1; done
curl -sf "http://127.0.0.1:$PORT/ready" >/dev/null || { tail -30 "$WORK/logs/server.log"; exit 1; }
# The firewall of a BLOK Cloud host lets in only what is its own. The machine reaches its public address from there or from the one it has inside.
if ! curl -sf -m 5 "$URL/ready" >/dev/null && command -v nft >/dev/null; then
  inside=$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')
  nft -a list ruleset | awk '/^table/ { t = $2 " " $3 } /chain/ { c = $2 } /hook input/ && /policy drop/ { print t, c }' |
    while read -r family table chain; do nft insert rule "$family" "$table" "$chain" ip saddr "{ $PUBLIC_IP, $inside }" tcp dport "$PORT" accept; done
fi
curl -sf -m 10 "$URL/ready" >/dev/null || { echo "This machine does not reach itself at $URL: open port $PORT to $PUBLIC_IP." >&2; exit 1; }

say "Making an account and deploying with the official CLI (builds the image here)"
cd "$APP/contract"
export BLOK_URL=$URL TARGET=blok RUNNER=supervisor BLOK_DB=$DB
bun account.ts
field() { sed -n "s/.*\"$1\": \"\\(.*\\)\".*/\\1/p" .contract/blok.json; }
export TRIGGER_API_URL=$URL TRIGGER_PROJECT_REF TRIGGER_ACCESS_TOKEN
TRIGGER_PROJECT_REF=$(field projectRef) TRIGGER_ACCESS_TOKEN=$(field pat)
if ! (cd example && CI=1 \
  node ../node_modules/trigger.dev/dist/esm/index.js deploy --skip-update-check --skip-telemetry --local-build --network host --env prod) > "$WORK/logs/deploy.log" 2>&1; then
  tail -40 "$WORK/logs/deploy.log"; exit 1
fi
grep -i "deployed" "$WORK/logs/deploy.log"

unset TRIGGER_API_URL TRIGGER_PROJECT_REF TRIGGER_ACCESS_TOKEN

say "Running $TESTS in sandboxes"
status=0
# shellcheck disable=SC2086
bun test $TESTS 2>&1 | tee "$WORK/logs/tests.log" | grep -E "^\(|^error| pass$| fail$" || status=1
grep -qE "^ *0 fail$" "$WORK/logs/tests.log" || status=1

say "What became of the sandboxes"
"$PG/psql" -h 127.0.0.1 -p $DB_PORT -U postgres trigger_dev -c "SELECT state, ended_because, count(*) FROM sandboxes GROUP BY 1, 2" \
  -c "SELECT count(*) AS runs, percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM started_at - created_at) * 1000) AS taken_ms_p50 FROM runs WHERE started_at IS NOT NULL"
echo "Logs in $WORK/logs. To stop: kill -TERM -- -\$(cat $WORK/server.pid)"
exit $status
