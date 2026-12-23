#!/usr/bin/env bash
# Launch independent groups; never reset the working onir_m04b_test DB.
set -u
cd "$(dirname "$0")/.."
if ! node -e 'try {const u=new URL(process.env.TEST_DATABASE_URL); if (u.pathname!=="/onir_m05_suite_test"||!["localhost","127.0.0.1","[::1]"].includes(u.hostname)||process.env.M05_ALLOW_RESET!=="yes") process.exit(1)}catch{process.exit(1)}'; then
  echo 'Refused: TEST_DATABASE_URL must be a loopback disposable onir_m05_suite_test in a dedicated local PostgreSQL instance; set M05_ALLOW_RESET=yes.' >&2
  exit 2
fi
if [[ ! -x node_modules/.bin/vitest ]]; then echo 'Install project dependencies first.' >&2; exit 2; fi
mkdir -p "${M05_RESULT_DIR:-/tmp/onir-m05-results}"
RESULTS="${M05_RESULT_DIR:-/tmp/onir-m05-results}"
status=0
run() {
  local name="$1"; shift
  printf '\n=== %s ===\n' "$name"
  "$@" 2>&1 | tee "$RESULTS/$name.log"
  local code=${PIPESTATUS[0]}
  printf '%s\t%s\n' "$name" "$code" >> "$RESULTS/status.tsv"
  if ((code != 0)); then status=1; fi
}
: > "$RESULTS/status.tsv"
# Do not send test cache traffic to existing local nodes. Unit tests use L1 only.
unset RUNTIME_CACHE_URL VALKEY_URL
export RUNTIME_CACHE_ENABLED=false
run flag-cache-off npm test -- tests/m05-cache-off.test.ts
run private-consumers npm run test:integration -- tests/integration/m05-owner-consumers.test.ts
run existing-search npm run test:integration -- tests/integration/search-v2-postgres.test.ts tests/integration/search-v2-sql-compiler.test.ts
run existing-resource npm run test:integration -- tests/integration/conversation-source-resource.test.ts
run existing-bundle npm run test:integration -- tests/integration/chatbot-bundle-commit.test.ts tests/integration/chatbot-bundle-structural-import.test.ts
run existing-runtime npm test -- tests/business-view-runtime-execution.test.ts tests/business-view-runtime-parameters.test.ts tests/business-view-runtime-attachment.test.ts tests/business-view-reserved-parameters.test.ts
cat "$RESULTS/status.tsv"
exit "$status"
