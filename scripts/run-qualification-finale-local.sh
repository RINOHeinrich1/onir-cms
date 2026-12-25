#!/usr/bin/env bash
# ADR-0193/0194/0196: dedicated local evidence only. No database reset, deploy or publish.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mode="${1:-run}"
case "$mode" in run|expiry|report|preflight) ;; *) echo "Usage: $0 run|expiry|report|preflight" >&2; exit 2;; esac
[[ "${M07_LOCAL_CONFIRM:-}" == onir-final-local-only ]] || { echo "Explicit local confirmation required"; exit 2; }
[[ -z "${M07_PREPROD_CONFIRM:-}" ]] || { echo "Refusing preprod confirmation"; exit 2; }
[[ "${M07_LOCAL_WORKDIR:-}" =~ ^/tmp/onir-final-[A-Za-z0-9._-]+$ && -d "$M07_LOCAL_WORKDIR" ]] || { echo "Create a private work directory first"; exit 2; }
work="$M07_LOCAL_WORKDIR"
# Reject symlinks before opening any output files.
[[ "$(realpath "$work")" == "$work" && "$(stat -c %a "$work")" == 700 ]] || { echo "Private mode 700 directory required"; exit 2; }
export M07_BASE_URL=http://127.0.0.1:3310 M07_NODE_PROBE=yes
export M07_FIXTURE_FILE="$work/fixture.json" STORAGE_DRIVER=disk MEDIA_DIR="$work/media" REPLICA_COUNT=1
if [[ "$mode" == report ]]; then exec node scripts/qualification-finale-report.mjs "$work"; fi
[[ -d "$MEDIA_DIR" && "$(realpath "$MEDIA_DIR")" == "$MEDIA_DIR" ]] || { echo "Dedicated media directory required"; exit 2; }
# Next must not load existing shared .env credentials as implicit fallbacks.
for f in .env .env.local .env.production .env.production.local; do
  [[ ! -e "$f" ]] || { echo "Use a clean checkout without $f; export explicit local environment instead"; exit 2; }
done
unset M07_BASIC_USER M07_BASIC_PASSWORD M07_PREPROD_DATABASE_URL
: "${DATABASE_URL:?runtime onir_app URL required}" "${M07_LOCAL_DATABASE_URL:?fixture owner URL required}"
# No owner/platform credential available to the Next runtime, even by fallback.
export PLATFORM_DATABASE_URL="$DATABASE_URL" MIGRATION_DATABASE_URL="$DATABASE_URL" TEMPLATE_DATABASE_URL=
export ONIR_FICHE_OWNERSHIP=true ONIR_DATA_SOURCE_TRACE=1 RUNTIME_CACHE_ENABLED=true RUNTIME_CACHE_MODEL_ENABLED=1 REALTIME_MODE=valkey
export APP_URL="$M07_BASE_URL" PUBLIC_LINK_BASE_URL="$M07_BASE_URL"
: "${SESSION_SECRET:?dedicated local session secret required}" "${AI_PROVIDER_KEY:?dedicated local provider encryption key required}" "${LINK_TOKEN_KEY:?dedicated local link key required}"
: "${M07_LOCAL_CACHE_1:?dedicated loopback Valkey URL required}" "${M07_LOCAL_CACHE_2:?dedicated loopback Valkey URL required}" "${VALKEY_URL:?dedicated common loopback Valkey URL required}"
node --input-type=module - <<'JS'
import assert from "node:assert/strict";
const urls = ["M07_LOCAL_CACHE_1", "M07_LOCAL_CACHE_2", "VALKEY_URL"].map(k => new URL(process.env[k]));
for (const u of urls) assert(u.protocol === "redis:" && ["localhost", "127.0.0.1"].includes(u.hostname) && Number(u.port) > 1024 && (!u.pathname || u.pathname === "/" || u.pathname === "/0") && !u.search && !u.hash, "Dedicated loopback Valkey only");
assert(new Set(urls.map(u => u.port)).size === 3, "Distinct cache/cache/sync ports required");
JS
tsx=./node_modules/.bin/tsx
pw=./node_modules/.bin/playwright
[[ -x "$tsx" && -x "$pw" ]] || { echo "Install repository dependencies with Node 22 first"; exit 2; }
node --input-type=module - <<'JS'
import Redis from "ioredis";
for (const key of ["M07_LOCAL_CACHE_1", "M07_LOCAL_CACHE_2", "VALKEY_URL"]) {
  const client = new Redis(process.env[key], { lazyConnect:true, connectTimeout:3000, commandTimeout:3000, retryStrategy:()=>null });
  client.on("error",()=>{});
  try { await client.connect(); if (await client.ping() !== "PONG") throw new Error("Valkey unavailable"); }
  catch { throw new Error("BLOCKED dedicated Valkey not reachable: "+key); }
  finally { client.disconnect(); }
}
console.log("PASS preflight: three reachable local Valkey instances");
JS
"$tsx" scripts/m07-preprod-fixture.ts preflight
[[ "$mode" != preflight ]] || exit 0
[[ -f .next/BUILD_ID ]] || { echo "Build Next first with these local settings"; exit 2; }

pids=()
stop_nodes() {
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  for pid in "${pids[@]}"; do wait "$pid" 2>/dev/null || true; done
  pids=()
}
trap stop_nodes EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
start_nodes() {
  local flag="$1" suffix="$2" i port cache
  local v2org=""
  if [[ -f "$work/fixture.json" ]]; then
    v2org=$(node -e 'try{const f=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(f.actors?.admin?.tenant??"")}catch{}' "$work/fixture.json")
  fi
  node --input-type=module - <<'JS'
import net from "node:net";
for (const port of [3310,3311]) await new Promise((ok,fail) => {
  const s = net.connect(port,"127.0.0.1");
  s.once("connect",()=>{s.destroy();fail(new Error("Local node port already in use: "+port));});
  s.once("error",e=>e.code==="ECONNREFUSED"?ok():fail(e));
});
JS
  for i in 1 2; do
    port=$((3309+i))
    if [[ "$i" == 1 ]]; then cache="$M07_LOCAL_CACHE_1"; else cache="$M07_LOCAL_CACHE_2"; fi
    # Owner URL is deliberately removed from the server environment.
    env -u M07_LOCAL_DATABASE_URL -u M07_PROVIDER_ID -u M07_PROVIDER_MODEL \
      ONIR_BUSINESS_VIEW_CHAT="$flag" RUNTIME_CACHE_URL="$cache" \
      ONIR_SEARCH_V2_ENABLED=1 ONIR_SEARCH_V2_ORGANIZATIONS="$v2org" \
      node node_modules/next/dist/bin/next start -H 127.0.0.1 -p "$port" \
      >"$work/node-${i}-${suffix}.log" 2>&1 &
    pids+=("$!")
  done
  for i in 1 2; do
    port=$((3309+i))
    local healthy=no
    for attempt in {1..90}; do
      kill -0 "${pids[i-1]}" 2>/dev/null || break
      if curl -fsS --max-time 2 "http://127.0.0.1:$port/api/health" 2>/dev/null | node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{try{if(JSON.parse(s).ok!==true)process.exitCode=1}catch{process.exitCode=1}})' ; then healthy=yes; break; fi
      sleep 1
    done
    [[ "$healthy" == yes ]] || { echo "BLOCKED node $i / $suffix failed health; inspect private log"; return 1; }
  done
  echo "Nodes 3310/3311 healthy; ONIR_BUSINESS_VIEW_CHAT=$flag; local caches distinct + sync common"
}
phase() {
  local name="$1" pattern="$2"
  # Raw Playwright logs/JSON can contain URLs, cookies and test data: private only.
  if M07_PHASE="$name" M07_REPORT_FILE="$work/report-$name.json" \
    "$pw" test --config=playwright.m07.config.ts --grep "$pattern" >"$work/test-$name.log" 2>&1; then
    echo "$name: browser runner exit 0"
  else
    echo "$name: browser runner nonzero; inspect private report"
  fi
}
if [[ "$mode" == expiry ]]; then
  [[ -f "$work/fixture.json" && -f "$work/expiry.json" ]] || { echo "BLOCKED no actual URL/fixture"; exit 2; }
  start_nodes true expiry
  phase expiry '^.*Ressource privée — expiration naturelle'
  stop_nodes
  exec node scripts/qualification-finale-report.mjs "$work"
fi
[[ ! -e "$work/fixture.json" && ! -e "$work/expiry.json" ]] || { echo "Refusing to overwrite an existing run. Use expiry/report or a fresh directory."; exit 2; }
start_nodes false off
if "$tsx" scripts/m07-preprod-fixture.ts seed >"$work/setup.log" 2>&1; then
  echo "Fixture seeded"
else
  echo "Fixture setup nonzero; independent tests continue if manifest available"
fi
if [[ -f "$work/fixture.json" ]]; then
  stop_nodes
  start_nodes false off
  phase ui 'UI — revalidation après promotion'
  phase off 'Chat réel v2 —|Assistant (starter|immersive) — flag OFF'
fi
stop_nodes
start_nodes true on
if [[ -f "$work/fixture.json" ]]; then
  phase on 'Assistant (starter|immersive) — flag ON|Template (starter|immersive) — source conversationnelle|Ressource — navigation|Ressource privée réelle —'
  if [[ "${M07_LOCAL_EXPIRY:-defer}" == wait ]]; then
    phase expiry 'Ressource privée — expiration naturelle'
  else
    echo "Expiry deferred: run expiry on this same DB/work directory after natural 1h TTL"
  fi
fi
stop_nodes
node scripts/qualification-finale-report.mjs "$work"
