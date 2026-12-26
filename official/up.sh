#!/bin/sh
# Starts the official Trigger.dev, the reference every contract test must pass on first.
#   official/up.sh          start (http://localhost:8030)
#   official/up.sh fetch    only get its files
#   official/up.sh stop     stop, keeping the data
#   official/up.sh reset    stop and delete its volumes
# OFFICIAL_PROJECT names another set of containers and volumes (not at the same time: the ports are the same).
# For files.test.ts and chat.test.ts, put its store's address in /etc/hosts under the name it gives, `minio`:
#   docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' trigger-official-minio-1
# To deploy to it, start it with OFFICIAL_ORIGIN=http://<this machine, from a container>:8030.
# Needs Docker with compose, and git. Secrets are generated on the first run in official/.src (not committed).
set -eu
VERSION=4.9.10
cd "$(dirname "$0")"
SRC=.src/$VERSION
if [ ! -d "$SRC/hosting" ]; then
  mkdir -p .src
  git clone -q --depth 1 --branch "v.docker.$VERSION" --filter=blob:none --sparse \
    https://github.com/triggerdotdev/trigger.dev "$SRC"
  git -C "$SRC" sparse-checkout set hosting/docker
fi
OVERRIDE=$PWD/override.yml
export SLACK_CERT=$PWD/.src/slack
if [ ! -f "$SLACK_CERT/cert.pem" ]; then
  mkdir -p "$SLACK_CERT"
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj /CN=slack.com -addext subjectAltName=DNS:slack.com \
    -keyout "$SLACK_CERT/key.pem" -out "$SLACK_CERT/cert.pem" 2>/dev/null
  chmod 644 "$SLACK_CERT/cert.pem"
fi
cd "$SRC/hosting/docker"
if [ ! -f .env ]; then
  cp .env.example .env
  ./generate-secrets.sh >/dev/null
  sed -i.bak "s/^TRIGGER_IMAGE_TAG=.*/TRIGGER_IMAGE_TAG=v$VERSION/" .env && rm .env.bak
fi
compose() { docker compose -p "${OFFICIAL_PROJECT:-trigger-official}" -f webapp/docker-compose.yml -f worker/docker-compose.yml -f "$OVERRIDE" --env-file .env "$@"; }
case "${1:-up}" in
  fetch) ;;
  stop) compose stop ;;
  reset) compose down -v ;;
  up)
    # A cluster of one: it answers only once it holds every slot.
    compose up -d --quiet-pull webhook-redis
    until compose exec -T webhook-redis redis-cli ping >/dev/null 2>&1; do sleep 0.2; done
    compose exec -T webhook-redis redis-cli cluster addslotsrange 0 16383 >/dev/null || true
    compose up -d --quiet-pull
    i=0
    until curl -fsS -o /dev/null http://localhost:8030/healthcheck 2>/dev/null; do
      i=$((i + 1))
      [ "$i" -lt 120 ] || { echo "the webapp did not become healthy in 4 minutes" >&2; compose logs --tail 40 webapp >&2; exit 1; }
      sleep 2
    done
    # Its queue metrics have one more switch, kept in Redis.
    compose exec -T redis redis-cli set queue_metrics:enabled 1 >/dev/null
    echo "official Trigger.dev $VERSION on http://localhost:8030" ;;
  *) echo "usage: official/up.sh [up|fetch|stop|reset]" >&2; exit 2 ;;
esac
