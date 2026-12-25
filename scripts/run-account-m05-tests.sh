#!/usr/bin/env bash
# ADR-0197 M05 technical checks. No installation, deployment or publication.
set -uo pipefail
umask 077
cd "$(dirname "$0")/.."
test -x node_modules/.bin/vitest || { echo "BLOCKED dépendances racine absentes"; exit 2; }
status=0
run() {
  local label="$1"; shift
  printf '\n=== %s ===\n' "$label"
  "$@"
  local code=$?
  if ((code==0)); then echo "PASS $label"; else echo "FAIL $label ($code)"; status=1; fi
}
run focused npx --no-install vitest run tests/iframe-frame.test.ts tests/registered-account-logout.test.ts   tests/account-profile.test.ts tests/account-password.test.ts tests/account-two-factor.test.ts   tests/template-account-profile.test.ts tests/template-sdk-contract.test.ts tests/template-contract.test.ts   tests/standalone-artifact.test.ts tests/standalone-edge.test.ts tests/conversation-history.test.ts   tests/start-conversation-force-new.test.ts tests/fiche-access-context.test.ts tests/fiche-ownership-validation.test.ts   tests/template-resource-token.test.ts tests/conversation-sources.test.ts tests/default-starter-template.test.ts
if node -e 'try { const u=new URL(process.env.TEST_DATABASE_URL); if(!["postgres:","postgresql:"].includes(u.protocol)||!["127.0.0.1","localhost","[::1]"].includes(u.hostname)||u.pathname!=="/onir_account_m05_suite_test"||process.env.ONIR_ACCOUNT_M05_ALLOW_RESET!=="yes")process.exit(1); }catch{process.exit(1)}'; then
  # setupDb drops public. Separate local disposable instance/database only.
  run integration npm run test:integration -- tests/integration/account-profile.test.ts     tests/integration/account-password.test.ts tests/integration/account-password-migration.test.ts     tests/integration/account-two-factor.test.ts tests/integration/account-two-factor-migration.test.ts
  run owner-regression npm run test:integration -- tests/integration/m05-owner-consumers.test.ts     tests/integration/conversation-source-resource.test.ts tests/integration/template-fiche-data.test.ts     tests/integration/search-v2-postgres.test.ts tests/integration/search-v2-sql-compiler.test.ts
else
  echo "BLOCKED integration/owner-regression : base jetable onir_account_m05_suite_test + ONIR_ACCOUNT_M05_ALLOW_RESET=yes requises"
  status=2
fi
run typecheck npm run typecheck
# Include M04 targeted lint left open and M05. Never rewrite the old release.
mapfile -t lintfiles < <(git diff --name-only --diff-filter=ACM 5cf1ff053698d4f2e22965d8b7822d9e5141207e -- '*.ts' '*.tsx' '*.js' '*.mjs' '*.json' | while IFS= read -r f; do [[ -f "$f" ]] && printf '%s\n' "$f"; done)
if (("${#lintfiles[@]}")); then run lint npx --no-install biome check "${lintfiles[@]}"; else echo "BLOCKED lint: no diff files"; status=2; fi
run next-build npm run build
run standalone-build npm run build:standalone-runtime
run sdk bash -c 'cd packages/template-sdk && npm run typecheck && npm test && npm run build'
run starter node --test template-kit/template/tests/*.mjs
exit "$status"
