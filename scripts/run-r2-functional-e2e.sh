#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
PG_PORT="${R2_PG_PORT:-55442}"
VALKEY_PORT="${R2_VALKEY_PORT:-56390}"
APP_PORT="${R2_APP_PORT:-3018}"
PG_NAME="onir-r2-functional-pg"
VALKEY_NAME="onir-r2-functional-valkey"
MEDIA_DIR="$(mktemp -d /tmp/onir-r2-e2e-media-XXXXXX)"
ARTIFACTS_DIR="${E2E_R2_ARTIFACTS_DIR:-/tmp/opencode/ui05-r2-functional-artifacts}"
mkdir -p "$ARTIFACTS_DIR"
SERVER_LOG="${E2E_R2_SERVER_LOG:-/tmp/opencode/ui05-r2-functional-next.log}"
cleanup() {
  if [ -n "${NEXT_PID:-}" ]; then kill -- -"$NEXT_PID" >/dev/null 2>&1 || kill "$NEXT_PID" >/dev/null 2>&1 || true; wait "$NEXT_PID" >/dev/null 2>&1 || true; fi
  pkill -f "next dev -p ${APP_PORT}" >/dev/null 2>&1 || true
  docker rm -f "$PG_NAME" "$VALKEY_NAME" >/dev/null 2>&1 || true
  rm -rf "$MEDIA_DIR"
}
trap cleanup EXIT
docker rm -f "$PG_NAME" "$VALKEY_NAME" >/dev/null 2>&1 || true
docker run -d --name "$PG_NAME" -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=onir_ui05_r1_test -p "$PG_PORT:5432" postgres:16-alpine >/dev/null
docker run -d --name "$VALKEY_NAME" -p "$VALKEY_PORT:6379" valkey/valkey:8-alpine >/dev/null
for i in $(seq 1 60); do docker exec "$PG_NAME" pg_isready -U postgres -d onir_ui05_r1_test >/dev/null 2>&1 && break; sleep 1; done
sleep 2
docker exec "$PG_NAME" psql -U postgres -d onir_ui05_r1_test -v ON_ERROR_STOP=1 -c "DROP SCHEMA IF EXISTS public CASCADE;" >/dev/null
docker exec "$PG_NAME" psql -U postgres -d onir_ui05_r1_test -v ON_ERROR_STOP=1 -c "CREATE SCHEMA public;" >/dev/null
docker exec "$PG_NAME" psql -U postgres -d onir_ui05_r1_test -v ON_ERROR_STOP=1 -c "CREATE ROLE onir_app LOGIN PASSWORD 'onir_app' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS; GRANT ALL ON SCHEMA public TO onir_app;" >/dev/null
OWNER_URL="postgres://postgres:postgres@127.0.0.1:${PG_PORT}/onir_ui05_r1_test"
RUNTIME_URL="postgres://onir_app:onir_app@127.0.0.1:${PG_PORT}/onir_ui05_r1_test"
export MIGRATION_DATABASE_URL="$OWNER_URL"
export DATABASE_URL="$OWNER_URL"
export SESSION_SECRET="$(printf 'a%.0s' {1..64})"
export LINK_TOKEN_KEY="$(printf 'b%.0s' {1..64})"
export WEBHOOK_SECRET_KEY="$(printf 'c%.0s' {1..64})"
export AI_PROVIDER_KEY="$(printf 'd%.0s' {1..64})"
export STORAGE_DRIVER=disk MEDIA_DIR
export VALKEY_URL="redis://127.0.0.1:${VALKEY_PORT}" REALTIME_MODE=valkey
export ONIR_FICHE_OWNERSHIP=true ONIR_BUSINESS_VIEW_CHAT=true RUNTIME_CACHE_ENABLED=false
npm run db:migrate > "${ARTIFACTS_DIR}/migrations.log" 2>&1
export DATABASE_URL="$RUNTIME_URL"
pkill -f "next dev -p ${APP_PORT}" >/dev/null 2>&1 || true
setsid npm run dev -- -p "$APP_PORT" > "$SERVER_LOG" 2>&1 &
NEXT_PID=$!
for i in $(seq 1 120); do curl -fsS "http://127.0.0.1:${APP_PORT}/api/health" >/dev/null 2>&1 && break; sleep 1; done
export E2E_UI05_R2=1 E2E_BASE_URL="http://127.0.0.1:${APP_PORT}" E2E_DATABASE_URL="$OWNER_URL" E2E_R2_ARTIFACTS_DIR="$ARTIFACTS_DIR"
npx --no-install playwright test tests/e2e/project-creation-r2.spec.ts --reporter=list ${E2E_R2_GREP:+--grep "$E2E_R2_GREP"}
